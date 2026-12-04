// 舞台引擎 › 模组
// and the managed mods' text switches. Host RPCs: managedModsList / managedModDetail /
// managedModPlan / managedModSwitchPlan / managedModApply.
// Included in the asset-pack UI factory (mod-library.js): it uses the panel's one Modal / SubpageHead / StageSection /
// Popover / HintLine / ConfirmDialog.
//
// Switches are words, not lamps (blue / green / grey stay for entries). On a card the switch is one single-choice list of
// four: 全局开启 / 全局关闭 (global on/off, this card unset), 本卡开启 / 本卡关闭 (card on / off). A card
// key, when set, is the choice shown; picking a 全局 option clears it.
// The host still resolves 本卡关闭 > 全局开启 > 本卡开启 > 全局关闭 (switches.effective). Every change is a host plan; its
// confirmations (code consent, a 本卡关闭 dependency, a version conflict) are asked with the host's own options, then
// managedModApply commits. The client never resolves dependencies itself.

// The one checked choice of a switch (and the words on the tag): the card key when set, else the global switch.
// The one word->colour key: 全局开启 blue / 本卡开启 green / either 关闭 grey (theme.css [data-sw]).
function modSwitchTone(word) { return word === '全局开启' ? 'global' : word === '本卡开启' ? 'card' : 'off'; }
function modSwitchWord(global, card) { return card === 'off' ? (globalThis.__dshTavernT?.("stageModManager.be4f68e9") ?? "本卡关闭") : card === 'on' ? (globalThis.__dshTavernT?.("stageModManager.e2e9b07f") ?? "本卡开启") : global === true ? (globalThis.__dshTavernT?.("stageModManager.d7a0e913") ?? "全局开启") : (globalThis.__dshTavernT?.("stageModManager.caeb9fb3") ?? "全局关闭"); }
const modSwitchOn = (global, card) => card !== 'off' && (global === true || card === 'on');
// The host's dependency reasons in player words.
const MOD_DEP_REASONS = { missing: (globalThis.__dshTavernT?.("common.6f7dc945") ?? "未安装"), version: (globalThis.__dshTavernT?.("stageModManager.98136eb1") ?? "版本不符"), operation: (globalThis.__dshTavernT?.("stageModManager.81e532ab") ?? "版本过旧"), disabled: (globalThis.__dshTavernT?.("conversationSettings.b9004e6f") ?? "未开启"), unauthorized: (globalThis.__dshTavernT?.("stageModManager.4d9cf9ea") ?? "未获允许") };
const MOD_STATUS_WORDS = { unauthorized: (globalThis.__dshTavernT?.("stageModManager.4d9cf9ea") ?? "未获允许"), incompatible: (globalThis.__dshTavernT?.("stageModManager.98136eb1") ?? "版本不符"), blocked: (globalThis.__dshTavernT?.("stageModManager.b0e5598f") ?? "无法运行") };
const modQuote = name => '「' + name + '」';
// A failed host call in player words (never a code); `nameOf(id)` names the mods a message mentions.
function modManagerError(error, nameOf) {
  const name = id => nameOf?.(id) || id, ids = error?.details?.ids || error?.details?.mods || [];
  if (error?.code === 'MOD_DEPENDENCY_CYCLE') {
    const ring = [...new Set(ids)].map(id => modQuote(name(id)));
    return (globalThis.__dshTavernT?.("stageModManager.8743bf37") ?? "不能安装：") + (ring.length > 2 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.de3e4aee", { p0: ring.join('') }) : (ring.join('') + '循环')) : ring.join((globalThis.__dshTavernT?.("stageAssetPackCardUi.9a3eb340") ?? "和"))) + (globalThis.__dshTavernT?.("stageModManager.e9cd758e") ?? "互相必需");
  }
  if (error?.code === 'MOD_CODE_CONFLICT') return [...new Set(ids)].map(id => modQuote(name(id))).join((globalThis.__dshTavernT?.("stageAssetPackCardUi.9a3eb340") ?? "和")) + (globalThis.__dshTavernT?.("stageModManager.fca7e834") ?? "不能同时开启");
  if (error?.code === 'MOD_REVISION_CONFLICT') return (globalThis.__dshTavernT?.("stageModManager.95fb45bf") ?? "内容已变化，请重试");
  if (error?.code === 'MOD_SESSION_REQUIRED') return (globalThis.__dshTavernT?.("stageModManager.5f00e794") ?? "新会话才能使用这项改动");
  if (error?.code === 'MOD_PERMISSION_DENIED') return (globalThis.__dshTavernT?.("stageModManager.10260dc7") ?? "没有权限进行这项操作");
  return (globalThis.__dshTavernT?.("modLibrary.51d3cb57") ?? "操作失败，请重试");
}

// The managed mods of the profile (and of a card, with `cardId`). Every surface re-reads after any applied change
// (dsh-tavern-mods-changed), so 高级设置 and 舞台设置 never disagree.
function useManagedMods(rpc, cardId) {
  const [data, setData] = React.useState(null), [error, setError] = React.useState(''), [busy, setBusy] = React.useState(false), life = React.useRef(0), latest = React.useRef(null), loadFailed = React.useRef(false);
  latest.current = data;
  const nameOf = id => latest.current?.mods.find(row => row.id === id)?.name;
  const reload = async () => {
    const own = life.current;
    try { const next = await rpc('managedModsList', cardId ? { cardId } : {}); if (own === life.current) { const cleared = loadFailed.current; loadFailed.current = false; setData(next); setError(shown => cleared ? '' : shown); } return next; }
    catch (e) { if (own === life.current) { loadFailed.current = true; setError(modManagerError(e, nameOf)); } }
  };
  React.useEffect(() => {
    life.current++; setData(null); loadFailed.current = false; setError(''); reload();
    const changed = () => reload(), events = typeof window === 'undefined' ? null : window;
    events?.addEventListener('dsh-tavern-mods-changed', changed);
    return () => { life.current++; events?.removeEventListener('dsh-tavern-mods-changed', changed); };
  }, [rpc, cardId]);
  // One host call at a time; a failure shows here in words and is rethrown to stop the caller.
  async function task(run) {
    const own = life.current;
    setBusy(true); loadFailed.current = false; setError('');
    try { return await run(latest.current); }
    catch (e) { if (own === life.current) setError(modManagerError(e, nameOf)); throw e; }
    finally { if (own === life.current) setBusy(false); }
  }
  const changed = () => window.dispatchEvent(new CustomEvent('dsh-tavern-mods-changed'));
  return { data, error, busy, reload, task, changed, nameOf, setError };
}

// Plan → ask each confirmation → apply. `askAll` dialogs show the host's message and options (取消 never writes);
// the result notice names what the plan also switched on for the card, and 新会话生效 when the host says so.
function useModPlans(rpc, mods) {
  const [ask, setAsk] = React.useState(null), [notice, setNotice] = React.useState('');
  const answer = confirmation => new Promise(resolve => setAsk({ confirmation, resolve }));
  async function execute(makePlan) {
    setNotice('');
    let plan;
    try { plan = await mods.task(data => makePlan(data)); } catch (_) { return null; }
    const answers = {};
    for (const confirmation of plan.confirmations || []) {
      const choice = await answer({ ...confirmation, planModId: plan.modId });
      setAsk(null);
      if (!choice || choice === 'cancel') return null;
      answers[confirmation.id] = choice;
    }
    try {
      const result = await mods.task(() => rpc('managedModApply', { token: plan.token, revision: plan.revision, answers }));
      mods.changed();
      const declined = new Set((plan.confirmations || []).filter(row => row.kind === 'card-off' && answers[row.id] !== 'enable').map(row => row.modId));
      const also = (plan.changes || []).filter(change => change.scope === 'card' && change.id !== plan.modId && change.after === 'on' && !declined.has(change.id)).map(change => modQuote(mods.nameOf(change.id) || change.id));
      const enabled = (plan.confirmations || []).filter(row => row.kind === 'card-off' && answers[row.id] === 'enable').map(row => modQuote(mods.nameOf(row.modId) || row.modId));
      const both = [...new Set([...also, ...enabled])];
      setNotice([both.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.e2ed0a90", { p0: both.join('、') }) : ('已同时开启' + both.join('、'))) : '', result?.requiresNewSession || plan.requiresNewSession ? (globalThis.__dshTavernT?.("stageModManager.f925bc22") ?? "新会话生效") : ''].filter(Boolean).join('；'));
      return { plan, result };
    } catch (_) { return null; }
  }
  const dialog = ask && h(ModConfirmation, { confirmation: ask.confirmation, nameOf: mods.nameOf, onAnswer: ask.resolve });
  return { execute, dialog, notice, setNotice };
}
// One plan confirmation: the title says what is being decided; the body is the host's message; the buttons are the host's
// options (the safe 取消 first and always there). The option that goes ahead is the one solid button.
const MOD_GO_OPTIONS = new Set(['enable', 'upgrade', 'approve']);
function ModConfirmation({ confirmation: c, nameOf, onAnswer }) {
  const name = id => modQuote(nameOf(id) || id);
  const title = c.kind === 'card-off' ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.7dc6e931", { p0: name(c.planModId) }) : ('开启' + name(c.planModId))) : c.kind === 'version-conflict' ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.46f1f0f6", { p0: name(c.modId) }) : (name(c.modId) + '版本不符')) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.0faa59ce", { p0: name(c.modId) }) : ('允许' + name(c.modId) + '运行'));
  const options = (c.options || []).filter(option => option.id !== 'cancel');
  return h(Modal, { title, onClose: () => onAnswer('cancel'), closable: false, className: 'ap-confirm fork-mod-prompt' },
    h('p', null, c.message),
    h(Actions, null, h(Button, { onClick: () => onAnswer('cancel') }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
      options.map(option => h(Button, { key: option.id, primary: MOD_GO_OPTIONS.has(option.id), 'data-autofocus': MOD_GO_OPTIONS.has(option.id) || undefined, onClick: () => onAnswer(option.id) }, option.label))));
}

// The switch tag: the checked choice + ⌄; the menu is one selection list with one ✓ — 全局开启 / 全局关闭, and on a card also
// 本卡开启 / 本卡关闭. No segmented control (owner: the scope is rarely changed). `disabled`: greyed while an upstream switch is
// off (舞台设置 › 基础设置 uses the same tag, asset-pack-card-ui.js StageSwitchTag); the stored choice stays shown.
const MOD_SWITCH_CHOICES = [[(globalThis.__dshTavernT?.("stageModManager.d7a0e913") ?? "全局开启"), 'global', true], [(globalThis.__dshTavernT?.("stageModManager.caeb9fb3") ?? "全局关闭"), 'global', false], [(globalThis.__dshTavernT?.("stageModManager.e2e9b07f") ?? "本卡开启"), 'card', 'on'], [(globalThis.__dshTavernT?.("stageModManager.be4f68e9") ?? "本卡关闭"), 'card', 'off']];
// A mod with activation 'card' (检定、数据删除、文字演出、计时器) is an engine interface the card or its skin declares
// (extensions.dsh_tavern.modSystem.mods / the skin's mods): it has no switch for the player. A card lists it only while it
// declares it, with the words of who declares, and its row still opens the mod's settings.
const modDeclared = row => row?.activation === 'card';
const modDeclaredOn = row => modDeclared(row) && row.switches?.effective === true;
function ModSwitchTag({ name, switches, cardScoped, busy, disabled, onChange }) {
  const { global, card } = switches || {}, word = modSwitchWord(global, cardScoped ? card : undefined);
  const item = ([label, scope, value]) => { const checked = label === word; return h('button', { key: label, type: 'button', role: 'menuitemradio', 'aria-checked': checked, className: 'ap-state-opt fork-mod-switch-opt', 'data-sw': modSwitchTone(label), onClick: () => { closeMenu.current?.(); if (!checked) onChange(scope, value); } },
    h('i', { className: 'ap-state-lamp', 'data-state': modSwitchTone(label), 'aria-hidden': true }), h('span', { className: 'ap-state-label' }, label), checked && h('span', { className: 'ap-state-check' }, h(Glyph, { name: 'check' }))); };
  const closeMenu = React.useRef(null);
  return h(Popover, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.91be2681", { p0: name }) : (name + ' 开关')), className: 'fork-mod-switch-anchor', stopClicks: true,
    trigger: ({ toggle, open }) => h('button', { type: 'button', className: 'fork-mod-switch', 'data-sw': modSwitchTone(word), 'data-on': switches?.effective || undefined, 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-busy': busy || undefined,
        'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackUi.2c7a1de2", { p0: name, p1: word }) : (name + '：' + word + '，更改')), disabled: busy || disabled || undefined, onClick: toggle },
      busy ? h(Spinner, { key: 'busy' }) : null, h('span', null, word), h(Glyph, { name: 'chevDown' })),
    content: close => { closeMenu.current = close; return h('div', { role: 'group', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.91be2681", { p0: name }) : (name + ' 开关')), className: 'fork-mod-switch-group' }, (cardScoped ? MOD_SWITCH_CHOICES : MOD_SWITCH_CHOICES.slice(0, 2)).map(item)); } });
}
// The right end of a row: a switched mod's tag, or a declared mod's words (本卡自带 / 皮肤自带 on a card, 由卡声明 off one)
// in the tag's place and type: the same box and colour key (本卡自带 is this card's, green like 本卡开启), no ⌄ (nothing to
// change here); the tooltip names who declares it.
function ModRowSwitch({ row, cardScoped, cardName, busy, change }) {
  if (!modDeclared(row)) return h(ModSwitchTag, { name: row.name, switches: row.switches, cardScoped, busy, onChange: (scope, value) => change(row, scope, value) });
  const byCard = cardScoped && row.switches?.card === 'on', words = !cardScoped ? (globalThis.__dshTavernT?.("stageModManager.5efe4adf") ?? "由卡声明") : byCard ? (globalThis.__dshTavernT?.("common.0120d1e8") ?? "本卡自带") : (globalThis.__dshTavernT?.("stageModManager.72bfef54") ?? "皮肤自带");
  const who = !cardScoped ? (globalThis.__dshTavernT?.("stageModManager.40bde669") ?? "用到它的卡自己声明") : byCard ? (cardName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.29e8e335", { p0: modQuote(cardName) }) : (modQuote(cardName) + '自带')) : (globalThis.__dshTavernT?.("stageModManager.f148bc4b") ?? "这张卡自带")) : (row.skinName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.5c5c40d7", { p0: modQuote(row.skinName) }) : ('舞台皮肤' + modQuote(row.skinName) + '自带')) : (globalThis.__dshTavernT?.("stageModManager.5a164ee0") ?? "舞台皮肤自带"));
  return h('span', { className: 'fork-mod-declared', 'data-sw': byCard ? 'card' : 'off', title: who, 'aria-label': row.name + '：' + words + '（' + who + '）' }, words);
}
// A switch change as host plans (managedModSwitchPlan). On a card a 全局 choice is two stored writes: clear this card's key
// (when set), then the global switch (when it differs) — each its own plan, the second on the revision after the first.
// The stage drops a mod switched off at once (dsh-tavern-mod-scope) and gets it back if
// the change is cancelled or fails with the mod still on.
function useModSwitchChange(rpc, mods, plans, cardId) {
  // The revision belongs to the displayed card context, even when writing the global scope.
  const plan = (row, scope, value, revision) => plans.execute(data => rpc('managedModSwitchPlan', { scope, kind: 'mod', id: row.id, value, ...(cardId ? { cardId } : {}), revision: revision ?? data.revision }));
  return async (row, scope, value) => {
    const before = row.switches, card = cardId ? before.card ?? null : null;
    const steps = scope === 'card' ? [['card', value]] : [...(card != null ? [['card', null]] : []), ...(before.global !== value ? [['global', value]] : [])];
    const after = scope === 'card' ? { global: before.global, card: value } : { global: value, card: null };
    const off = before.effective && !modSwitchOn(after.global, after.card);
    const scoped = enabled => window.dispatchEvent(new CustomEvent('dsh-tavern-mod-scope', { detail: { modId: row.id, enabled } }));
    if (off) scoped(false);
    let state = { global: before.global, card }, done = null, revision;
    for (const [stepScope, stepValue] of steps) {
      done = await plan(row, stepScope, stepValue, revision);
      if (!done) break;
      state = { ...state, [stepScope]: stepValue };
      revision = done.result.revision;
    }
    if (off && !done && modSwitchOn(state.global, state.card)) scoped(true);
    return done;
  };
}
// One dependency notice (the consumer runs without it) in words; `dep` is the dependency's row when it is listed.
function modNoticeText(notice, dep, cardId) {
  const reason = notice.reason === 'disabled' && cardId && dep?.switches?.card === 'off' ? (globalThis.__dshTavernT?.("stageModManager.8bfd093b") ?? "本卡已关闭") : MOD_DEP_REASONS[notice.reason] || notice.message;
  return (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.8c498baa", { p0: modQuote(dep?.name || notice.dependencyId), p1: reason }) : ('需要' + modQuote(dep?.name || notice.dependencyId) + '：' + reason));
}
const modShownNotices = row => (row?.notices || []).filter(notice => notice.policy !== 'silent' && notice.reason);

// The 舞台设置 › 模组 rows: icon · name · › · ⚠ (a dependency notice or a version conflict) · the switch tag. The whole row
// but the tag opens the mod's page.
function ManagedModRow({ row, cardId, cardName, busy, byId, change, onOpen, onVersion, takeFocus }) {
  const open = () => onOpen(row.id), jump = React.useRef(null), notice = modShownNotices(row)[0];
  React.useEffect(() => { if (takeFocus?.(row.id)) jump.current?.focus?.(); }, []);
  const warn = row.status === 'incompatible' && cardId ? h(HintLine, { compact: true, text: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.46f1f0f6", { p0: modQuote(row.name) }) : (modQuote(row.name) + '版本不符')), action: (globalThis.__dshTavernT?.("stageModManager.9263e46a") ?? "处理"), onAction: () => onVersion(row) })
    : notice ? h(HintLine, { compact: true, text: modNoticeText(notice, byId(notice.dependencyId), cardId) })
    : MOD_STATUS_WORDS[row.status] && row.switches.effective === false && row.switches.global ? h(HintLine, { compact: true, text: MOD_STATUS_WORDS[row.status] }) : null;
  return h('div', { className: 'ap-switch-row is-openable fork-mod-row', onClick: switchRowClick(open) },
    h('div', { className: 'ap-switch-main' },
      h('span', { className: 'ap-switch-name' }, h(Glyph, { name: MOD_GLYPHS[row.id] || 'widgets' }), h('span', null, row.name)), warn,
      h(ModRowSwitch, { row, cardScoped: !!cardId, cardName, busy, change }),
      h('button', { type: 'button', ref: jump, className: 'ap-kind-jump', 'aria-label': (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5c4234a8", { p0: row.name }) : (row.name + ' 设置')), title: row.name, onClick: open }, h(Glyph, { name: 'chevRight' }))));
}
// 舞台设置 › 模组: every installed mod with this card's switches. A version conflict of this card's lock is asked by planning
// the card's current choice again (the host answers with upgrade / keep-missing).
// Order: the mods the player switches first, then the ones this card or its skin declares (a mod it does not declare is not
// listed: nothing to do with it here); each group in the host's order.
function ManagedModSection({ rpc, cardId, cardName, onOpen, takeFocus }) {
  const mods = useManagedMods(rpc, cardId), plans = useModPlans(rpc, mods), change = useModSwitchChange(rpc, mods, plans, cardId);
  const installed = mods.data?.mods.filter(row => row.installed && !row.internal) || [], byId = id => mods.data?.mods.find(row => row.id === id);
  const switched = installed.filter(row => !modDeclared(row)), declared = installed.filter(modDeclaredOn);
  const item = row => h(ManagedModRow, { key: row.id, row, cardId, cardName, busy: mods.busy, byId, change, onOpen, takeFocus, onVersion: next => change(next, 'card', 'on') });
  const notice = plans.notice ? h('p', { className: 'ap-notice', role: 'status' }, h(Glyph, { name: 'check' }), h('span', null, plans.notice)) : null;
  const rows = [...switched, ...declared];
  return h(StageSection, { title: (globalThis.__dshTavernT?.("common.da121cbc") ?? "模组"), meta: mods.data ? rows.length : undefined, className: 'ap-widget-section fork-mod-section',
      help: (globalThis.__dshTavernT?.("stageModManager.67219449") ?? "全局开启 / 关闭对所有卡生效，并清除这张卡的设置；本卡开启 / 关闭只在这张卡生效。检定、数据删除、文字演出、计时器由卡或舞台皮肤自带，没有开关，只在自带它们的卡上列出。安装与卸载在侧栏首页的 舞台装置 › 舞台引擎 › 模组。") },
    h(ErrorBox, { error: mods.error, reload: mods.data ? null : mods.reload }), notice,
    !mods.data ? !mods.error && h(Loading) : rows.length ? rows.map(item) : h(EmptyState, { text: (globalThis.__dshTavernT?.("stageModManager.99ebafad") ?? "没有安装模组") }),
    plans.dialog);
}
// A mod page's head switch and its dependency notices (舞台设置 › 模组 › <mod>): the notices name what this mod runs without
// on this card; one the card disables offers 开启 (planned like any card 开启).
function useManagedModControls({ rpc, cardId, cardName, modId, name }) {
  const mods = useManagedMods(rpc, cardId), plans = useModPlans(rpc, mods), change = useModSwitchChange(rpc, mods, plans, cardId);
  const row = mods.data?.mods.find(item => item.id === modId), byId = id => mods.data?.mods.find(item => item.id === id);
  const toggle = row ? h(ModRowSwitch, { row: { ...row, name }, cardScoped: !!cardId, cardName, busy: mods.busy, change }) : null;
  const shown = modShownNotices(row);
  const notices = shown.length || mods.error || plans.notice ? h('div', { className: 'fork-mod-notices' },
    h(ErrorBox, { error: mods.error }),
    shown.map(notice => {
      const dep = byId(notice.dependencyId), enable = notice.reason === 'disabled' && dep?.installed && cardId;
      return h(HintLine, { key: notice.dependencyId, text: modNoticeText(notice, dep, cardId), action: enable ? (globalThis.__dshTavernT?.("common.256783b7") ?? "开启") : undefined, onAction: enable ? () => change(dep, 'card', 'on') : undefined });
    }),
    plans.notice ? h('p', { className: 'ap-notice', role: 'status' }, h(Glyph, { name: 'check' }), h('span', null, plans.notice)) : null) : null;
  return { toggle, notices, dialog: plans.dialog };
}

// 舞台引擎 › 模组: a row with the installed count and ›; it opens the manager.
function ModManagerEntry({ rpc, Row }) {
  const [open, setOpen] = React.useState(false), mods = useManagedMods(rpc), count = mods.data?.mods.filter(row => row.installed && !row.internal).length;
  return h(React.Fragment, null,
    h(Row, { title: (globalThis.__dshTavernT?.("stageModManager.3c1e271f") ?? "模组管理"), help: (globalThis.__dshTavernT?.("stageModManager.fe4aca80") ?? "安装、卸载模组，选择运行的版本，查看依赖。"), className: 'fork-mod-manager-entry' },
      h('button', { type: 'button', className: 'fork-mod-manager-open', 'aria-label': (globalThis.__dshTavernT?.("stageModManager.220daba4") ?? "打开模组管理"), onClick: () => setOpen(true) },
        count === undefined ? null : h('span', null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.671f3b57", { p0: count }) : (count + ' 个'))), h(Glyph, { name: 'chevRight' }))),
    open && h(ModManager, { rpc, onClose: () => setOpen(false) }));
}

// The manager: 已安装 and 可安装 (the library's local first-party distributions), and a mod's page.
function ModManager({ rpc, onClose }) {
  const mods = useManagedMods(rpc), plans = useModPlans(rpc, mods), change = useModSwitchChange(rpc, mods, plans);
  const [openId, setOpenId] = React.useState(null), back = React.useRef(null), importInput = React.useRef(null);
  const importFile = file => plans.execute(async () => {
    if (!/\.dshmod$/i.test(file.name)) throw Object.assign(new Error((globalThis.__dshTavernT?.("stageModManager.6c1ef0c5") ?? "请选择 .dshmod 模组文件")), { code: 'MOD_INVALID' });
    if (file.size > 128 * 1024 ** 2) throw Object.assign(new Error((globalThis.__dshTavernT?.("stageModManager.9c2f1c28") ?? "模组文件不能超过 128 MiB")), { code: 'MOD_INVALID' });
    const response = await fetch('/api/dsh-tavern/card-upload', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const upload = await response.json().catch(() => null);
    if (!response.ok || !upload?.ok) throw Object.assign(new Error(upload?.error || (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.293a2109", { p0: response.status }) : ('模组上传失败（HTTP ' + response.status + '）'))), { code: 'MOD_INVALID' });
    const plan = await rpc('managedModInspect', { uploadId: upload.uploadId });
    await mods.reload();
    return plan;
  });
  const all = mods.data?.mods.filter(row => !row.internal) || [], installed = all.filter(row => row.installed), available = all.filter(row => !row.installed);
  const detail = openId && all.find(row => row.id === openId);
  const goBack = () => { back.current = openId; setOpenId(null); };
  const notice = plans.notice ? h('p', { className: 'ap-notice', role: 'status' }, h(Glyph, { name: 'check' }), h('span', null, plans.notice)) : null;
  const list = (rows, label) => h('ul', { className: 'fork-mod-list', 'aria-label': label },
    rows.map(row => h(ModManagerRow, { key: row.id, row, busy: mods.busy, change, onOpen: () => setOpenId(row.id), focus: back.current === row.id })));
  return h(Modal, { title: (globalThis.__dshTavernT?.("stageModManager.3c1e271f") ?? "模组管理"), onClose, headless: true, className: 'fork-mod-manager', initialFocus: 'dialog' },
    detail ? h(ModManagerDetail, { key: detail.id, rpc, mods, plans, change, row: detail, notice, onBack: goBack })
      : h(React.Fragment, null,
        h('header', { className: 'ap-subhead fork-mod-manager-head' },
          h('h2', { className: 'ap-subhead-title' }, h('span', { className: 'ap-subhead-text' }, (globalThis.__dshTavernT?.("stageModManager.3c1e271f") ?? "模组管理")),
            h(Help, { label: (globalThis.__dshTavernT?.("stageModManager.ddf42f8b") ?? "模组管理 说明"), text: (globalThis.__dshTavernT?.("stageModManager.fdba23d5") ?? "模组是引擎的能力，安装后默认全局关闭。每个模组只运行一个版本；本卡开启与关闭在 舞台设置 › 模组；检定、数据删除、文字演出、计时器没有开关，由用到它们的卡自己声明。") })),
          h('span', { className: 'ap-subhead-tools' },
            h(Button, { disabled: mods.busy, onClick: () => importInput.current?.click() }, (globalThis.__dshTavernT?.("stageModManager.c50f1ee1") ?? "导入模组…")),
            h('input', { ref: importInput, type: 'file', hidden: true, tabIndex: -1, onChange: event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) importFile(file); } }),
            h(IconButton, { icon: 'close', label: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"), onClick: onClose }))),
        h(ErrorBox, { error: mods.error, reload: mods.data ? null : mods.reload }), notice,
        !mods.data ? !mods.error && h(Loading) : h(React.Fragment, null,
          h(StageSection, { title: (globalThis.__dshTavernT?.("assetPackCatalogueUi.eb88ff57") ?? "已安装"), meta: installed.length, foldKey: 'mod-manager/installed' },
            installed.length ? list(installed, (globalThis.__dshTavernT?.("stageModManager.7944d3f4") ?? "已安装的模组")) : h(EmptyState, { compact: true, text: (globalThis.__dshTavernT?.("stageModManager.99ebafad") ?? "没有安装模组") })),
          available.length ? h(StageSection, { title: (globalThis.__dshTavernT?.("stageModManager.cee8815a") ?? "可安装"), meta: available.length, foldKey: 'mod-manager/available', help: (globalThis.__dshTavernT?.("stageModManager.8fa97df0") ?? "本机已有、尚未安装的模组。") }, list(available, (globalThis.__dshTavernT?.("stageModManager.8e571c1b") ?? "可安装的模组"))) : null)),
    plans.dialog);
}
function ModManagerRow({ row, busy, change, onOpen, focus }) {
  const name = React.useRef(null), notice = modShownNotices(row).find(item => !item.optional), problem = row.installed && MOD_STATUS_WORDS[row.status];
  React.useEffect(() => { if (focus) name.current?.focus?.(); }, []);
  return h('li', { className: 'fork-mod-list-row', onClick: packRowClick(onOpen) },
    h('span', { className: 'fork-mod-list-icon', 'aria-hidden': true }, h(Glyph, { name: MOD_GLYPHS[row.id] || 'widgets' })),
    h('span', { className: 'fork-mod-list-title' },
      h('button', { type: 'button', ref: name, className: 'fork-mod-list-name', title: row.name, onClick: e => { e.stopPropagation(); onOpen(); } }, row.name),
      h('span', { className: 'fork-mod-list-version' }, row.version || row.versions?.[0]?.version || ''),
      row.experimental ? h('span', { className: 'fork-mod-list-version' }, (globalThis.__dshTavernT?.("stageModManager.2600d798") ?? "实验性")) : null),
    problem || notice ? h(HintLine, { compact: true, text: problem || MOD_DEP_REASONS[notice.reason] || notice.message }) : null,
    row.installed ? h(ModRowSwitch, { row, cardScoped: false, busy, change }) : h('span', { className: 'fork-mod-list-value' }, (globalThis.__dshTavernT?.("common.6f7dc945") ?? "未安装")),
    h('span', { className: 'fork-mod-list-chevron', 'aria-hidden': true }, h(Glyph, { name: 'chevRight' })));
}
// A labelled row of the mod page: name (+ meta, 「?」) left, the value right (iOS: grouped rows with values).
function ModInfoRow({ label, help, meta, children }) {
  return h('div', { className: 'fork-mod-info-row' },
    h('span', { className: 'fork-mod-info-label' }, h('span', null, label), meta ? h('span', { className: 'fork-mod-info-meta' }, meta) : null, help ? h(Help, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label + ' 说明')), text: help }) : null),
    h('span', { className: 'fork-mod-info-value' }, children));
}
const MOD_DATA_HELP = {
  config: (globalThis.__dshTavernT?.("stageModManager.fa782378") ?? "模组参数：有全局默认值，卡里可以写本卡值，本卡值随卡带走。在 舞台设置 › 模组 修改。"),
  preferences: (globalThis.__dshTavernT?.("stageModManager.f3009412") ?? "玩家偏好：只存在全局，不随卡带走。"),
  assets: (globalThis.__dshTavernT?.("stageModManager.0e374657") ?? "素材条目：蓝灯常驻、绿灯按关键词、关闭，跟着卡走。在 舞台素材 管理。")
};
// A mod's page: 版本 (the one running version; 安装 for a mod not installed yet) · 依赖 (id + range, the host's state) · 冲突 ·
// 数据 (设置 / 玩家偏好 / 素材) · the red 卸载模组… behind a confirmation.
function ModManagerDetail({ rpc, mods, plans, change, row, notice, onBack }) {
  const [detail, setDetail] = React.useState(null), [confirm, setConfirm] = React.useState(null), [pick, setPick] = React.useState(null);
  React.useEffect(() => { let alive = true; rpc('managedModDetail', { modId: row.id }).then(next => { if (alive) setDetail(next); }, e => { if (alive) mods.setError(modManagerError(e, mods.nameOf)); }); return () => { alive = false; }; }, [row.id, mods.data?.revision]);
  const versions = row.versions || [], chosen = pick || row.version || versions[0]?.version, digest = version => versions.find(item => item.version === version)?.digest;
  const plan = (action, version) => plans.execute(data => rpc('managedModPlan', { action, modId: row.id, ...(version ? { version, digest: digest(version) } : {}) }));
  async function uninstall() {
    let ready;
    try { ready = await mods.task(() => rpc('managedModPlan', { action: 'uninstall', modId: row.id })); } catch (_) { return; }
    // 「以后不再显示」 on 卸载模组 hides the kind 'mod-uninstall' (hidden-confirms.js); the host plan is still applied as planned.
    if (hiddenConfirms.has('mod-uninstall')) { try { await applyPlan(ready); } catch (_) {} return; }
    setConfirm(ready);
  }
  const applyPlan = async ready => { await mods.task(() => rpc('managedModApply', { token: ready.token, revision: ready.revision, answers: {} })); mods.changed(); onBack(); };
  const apply = () => applyPlan(confirm);
  const deps = row.dependencies || [], depNotice = id => (detail?.dependencies || row.notices || []).find(item => item.dependencyId === id), byId = id => mods.data?.mods.find(item => item.id === id);
  const config = detail?.config, labels = list => list?.length ? list.map(field => field.label).join('、') : (globalThis.__dshTavernT?.("common.72077749") ?? "无");
  const conflicts = detail?.conflicts || [], assets = detail?.assetKinds, dependents = (detail?.dependents || []).map(item => modQuote(byId(item.consumerId)?.name || item.consumerId));
  return h('article', { className: 'fork-mod-manager-page', onKeyDown: subpageKeys(onBack) },
    h(SubpageHead, { parent: (globalThis.__dshTavernT?.("stageModManager.3c1e271f") ?? "模组管理"), title: row.name, onBack, help: row.summary ? h(Help, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: row.name }) : (row.name + ' 说明')), text: row.summary }) : null,
      tools: row.installed ? h(ModRowSwitch, { row, cardScoped: false, busy: mods.busy, change }) : null }),
    h(ErrorBox, { error: mods.error }), notice,
    h(StageSection, { title: (globalThis.__dshTavernT?.("assetPackCatalogueUi.989d1aff") ?? "版本"), foldKey: 'mod-manager/version' },
      h(ModInfoRow, { label: (globalThis.__dshTavernT?.("stageModManager.57c183b4") ?? "模组 ID") }, h('span', { className: 'fork-mod-info-meta' }, row.id)),
      h(ModInfoRow, { label: row.installed ? (globalThis.__dshTavernT?.("stageModManager.bf4f8536") ?? "运行版本") : (globalThis.__dshTavernT?.("assetPackCatalogueUi.989d1aff") ?? "版本"), help: (globalThis.__dshTavernT?.("stageModManager.a95e8e99") ?? "每个模组只运行一个版本；库里保留的其他版本可以在这里切换。") },
        h(InlineField, { kind: 'menu', label: row.installed ? (globalThis.__dshTavernT?.("stageModManager.bf4f8536") ?? "运行版本") : (globalThis.__dshTavernT?.("assetPackCatalogueUi.989d1aff") ?? "版本"), hideLabel: true, value: chosen, disabled: mods.busy || versions.length < 2,
          options: versions.map(item => ({ value: item.version, label: item.version })), onCommit: version => row.installed ? version !== row.version && plan('selectVersion', version) : setPick(version) })),
      row.installed ? null : h('div', { className: 'fork-mod-install-action' }, h(Button, { primary: true, disabled: mods.busy || !chosen, onClick: () => plan('install', chosen) }, (globalThis.__dshTavernT?.("common.087db63a") ?? "安装")))),
    h(StageSection, { title: (globalThis.__dshTavernT?.("stageModManager.601a1d0e") ?? "依赖"), meta: deps.length, foldKey: 'mod-manager/dependencies', help: (globalThis.__dshTavernT?.("stageModManager.2a5e8676") ?? "本卡开启时，必需的依赖会一起开启；缺少时这个模组会少一部分功能。") },
      deps.length ? deps.map(dep => {
        const other = byId(dep.id), state = depNotice(dep.id), text = state?.reason ? MOD_DEP_REASONS[state.reason] || state.message : other?.installed ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.a1a76712", { p0: other.version }) : ('已安装 ' + other.version)) : (globalThis.__dshTavernT?.("common.6f7dc945") ?? "未安装");
        return h(ModInfoRow, { key: dep.id, label: other?.name || dep.id, meta: (other ? dep.id + ' ' : '') + dep.range + (dep.optional ? (globalThis.__dshTavernT?.("stageModManager.f9462615") ?? " · 可选") : '') },
          state?.reason && !dep.optional && state.reason !== 'disabled' ? h(React.Fragment, null, h(HintLine, { compact: true, text }), h('span', { 'aria-hidden': true }, text)) : h('span', null, text));
      }) : h(EmptyState, { compact: true, text: (globalThis.__dshTavernT?.("stageModManager.cbfde1a7") ?? "不依赖其他模组") }),
      dependents.length ? h(ModInfoRow, { label: (globalThis.__dshTavernT?.("stageModManager.a0da1a57") ?? "被依赖"), help: (globalThis.__dshTavernT?.("stageModManager.dc12a34b") ?? "这些模组必需它。") }, h('span', { className: 'fork-mod-info-list' }, dependents.join('、'))) : null),
    conflicts.length ? h(StageSection, { title: (globalThis.__dshTavernT?.("stageModManager.dc601329") ?? "冲突"), meta: conflicts.length, foldKey: 'mod-manager/conflicts', help: (globalThis.__dshTavernT?.("stageModManager.2afd9248") ?? "冲突的两个模组不能同时开启。") },
      conflicts.map(item => h(ModInfoRow, { key: item.id, label: byId(item.id)?.name || item.id, meta: (byId(item.id) ? item.id + ' ' : '') + item.range },
        h('span', null, byId(item.id)?.switches?.effective ? (globalThis.__dshTavernT?.("imageSettings.d78cde07") ?? "已开启") : byId(item.id)?.installed ? (globalThis.__dshTavernT?.("assetPackCatalogueUi.eb88ff57") ?? "已安装") : (globalThis.__dshTavernT?.("common.6f7dc945") ?? "未安装"))))) : null,
    h(StageSection, { title: (globalThis.__dshTavernT?.("dataPicker.54b8a90b") ?? "数据"), foldKey: 'mod-manager/data' },
      !detail ? h(Loading, { shape: 'fields' }) : h(React.Fragment, null,
        h(ModInfoRow, { label: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), help: MOD_DATA_HELP.config }, h('span', { className: 'fork-mod-info-list' }, labels(config?.fields))),
        h(ModInfoRow, { label: (globalThis.__dshTavernT?.("stageModManager.e211c732") ?? "玩家偏好"), help: MOD_DATA_HELP.preferences }, h('span', { className: 'fork-mod-info-list' }, labels(config?.preferenceFields))),
        assets ? h(ModInfoRow, { label: (globalThis.__dshTavernT?.("common.75e00c77") ?? "素材"), help: MOD_DATA_HELP.assets }, h('span', { className: 'fork-mod-info-list' }, labels(assets))) : null)),
    row.installed && row.globalRoot !== false ? h('div', { className: 'fork-mod-danger' }, h(Button, { className: 'ap-danger-text', disabled: mods.busy, onClick: uninstall }, (globalThis.__dshTavernT?.("stageModManager.ab43f4e5") ?? "卸载模组…"))) : null,
    confirm && h(ConfirmDialog, { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.9b43113f", { p0: modQuote(row.name) }) : ('卸载' + modQuote(row.name))), danger: true, confirmLabel: (globalThis.__dshTavernT?.("stageModManager.200cf155") ?? "卸载"), hide: 'mod-uninstall', onConfirm: apply, onClose: () => setConfirm(null),
      body: confirm.retainedByCards?.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.f07d88ca", { p0: confirm.retainedByCards.length }) : (confirm.retainedByCards.length + ' 张卡仍在用它，这些卡保留它的代码；其他卡会缺少这个模组。')) : (globalThis.__dshTavernT?.("stageModManager.9439dce2") ?? "用到它的卡会缺少这个模组；卡里的选择和设置保留。"),
      extra: dependents.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("stageModManager.4dfaec14", { p0: dependents.join('、') }) : (dependents.join('、') + '需要它。')) : undefined }));
}
