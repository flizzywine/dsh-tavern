// One menu for a card wherever the card list shows it (人物卡库 grid: ⋯, right click, long press; the card's detail
// header ⋯; the 游玩 card picker): 导出, 另存副本, 重命名, 上传封面…, 标签 ›, 收藏, 选择, 更新, then 删除 (confirmed).
// useTavernCardActions owns what the items do; TavernCardMenu draws them for one card.
//
// opts: busy / setBusy, refresh() → cards, onError(text), onNotice(text), archiveSession, displayName(card), exportCard(card) (the export
// sheet), update (useTavernCardUpdate), uploadCover(card) (the cover's upload flow, useTavernCardCover; 人物卡库 only),
// onDuplicated(path), onDeleted(path), select(path) (starts selecting with it).
function useTavernCardActions(opts) {
  const askConfirm = useTavernConfirm();
  const report = error => opts.onError(String(error && error.message || error));
  const nameOf = card => opts.displayName ? opts.displayName(card) : card.displayName || card.name;
  async function run(work) {
    opts.setBusy(true); opts.onError('');
    try { return await work(); } catch (error) { report(error); } finally { opts.setBusy(false); }
  }
  // Renames the underlying card file AND updates JSON raw.data.name (card.name),
  // clearing any separate displayName override so file, UI and <character_card_name> stay unified.
  async function rename(card) {
    if (opts.busy) return;
    const current = nameOf(card);
    await askTavernText({ title: (globalThis.__dshTavernT?.("cardActions.a1bdc291") ?? "重命名人物卡"), initialValue: current, description: (globalThis.__dshTavernT?.("cardActions.a75f8293") ?? "留空恢复默认名称。"), allowEmpty: true, maxLength: 120,
      onSubmit: async function (displayName) {
        const trimmed = String(displayName || '').trim();
        const defaultName = String(card.name || '').trim();
        const targetName = trimmed || defaultName;
        if (!targetName) return;
        const currentStem = String(card.path || '').replace(/^.*\//, '').replace(/\.json$/i, '');
        if (targetName === current && targetName === defaultName && currentStem === targetName && !card.displayName) return;
        let nextPath = card.path;
        if (currentStem !== targetName) {
          const renamed = await rpc('renameResource', { path: card.path, name: targetName });
          if (renamed && renamed.resource && renamed.resource.path) nextPath = renamed.resource.path;
        }
        if (defaultName !== targetName) {
          await rpc('updateCard', { path: nextPath, patch: { name: targetName } });
        }
        await rpc('organizeCards', { action: 'cards', paths: [nextPath], displayName: '' });
        if (nextPath !== card.path || defaultName !== targetName) {
          if (typeof opts.onRenamed === 'function') await opts.onRenamed(card.path, nextPath, targetName);
          if (typeof window !== 'undefined' && nextPath !== card.path) {
            window.dispatchEvent(new CustomEvent('dsh-tavern-card-renamed', { detail: { oldPath: card.path, path: nextPath, name: targetName } }));
          }
        }
        await opts.refresh();
        notifyTavernDataChanged(['cards', 'sessions'], 'cards');
      } });
  }
  // A separate card to edit or experiment with; the original file is not touched.
  function duplicate(card) {
    if (opts.busy) return;
    return run(async () => {
      const copied = (await rpc('duplicateCard', { path: card.path })).card;
      await opts.refresh(); notifyTavernDataChanged(['cards'], 'cards');
      opts.onNotice((globalThis.__dshTavernT?.("cardActions.197d8db1") ?? "已另存副本，原卡未改动"));
      if (opts.onDuplicated) await opts.onDuplicated(copied.path);
    });
  }
  async function remove(card) {
    if (opts.busy) return;
    const name = nameOf(card);
    if (!await askConfirm((globalThis.__dshTavernT?.("cardActions.015c19d7") ?? "人物卡文件会被删除，不能撤销。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardActions.fca14d53", { p0: name }) : ('从人物卡库删除“' + name + '”？')), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: 'card' })) return;
    let chats;
    try { chats = await askTavernCardChatRemoval([card.path], askConfirm); }
    catch (error) { opts.onError((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9d9aaea3", { p0: String(error && error.message || error) }) : ('读取游玩记录失败，未删除人物卡：' + String(error && error.message || error)))); return; }
    await run(async () => {
      await rpc('deleteCard', { path: card.path });
      const chatRemoval = await removeTavernCardChats(chats, [{ path: card.path, ok: true }], opts.archiveSession);
      announceTavernSessionsUnavailable(chatRemoval.sessionIds, chatRemoval.reboundSessions);
      if (opts.onDeleted) opts.onDeleted(card.path);
      await opts.refresh(); notifyTavernDataChanged(['cards', 'sessions'], 'cards');
      if (chatRemoval.failedCount > 0 || chatRemoval.notice.indexOf('失败') >= 0) opts.onError(chatRemoval.notice);
    });
  }
  return {
    rename, duplicate, remove,
    exportCard: card => { if (!opts.busy) opts.exportCard(card); },
    update: opts.update ? card => { if (!opts.busy) opts.update.start(card.path, nameOf(card)); } : null,
    uploadCover: opts.uploadCover ? card => { if (!opts.busy) opts.uploadCover(card); } : null,
    select: opts.select || null
  };
}

// The menu of one card (content of a useContextMenu layer): the items, or the 标签 page (‹ back) of the same menu.
// `detail`: the card's own page, which shows the name's ✎ and the tags itself; its ⋯ holds the page's low-frequency
// actions instead: { exportCard() (the one export sheet) or exportFormats [{ label, note, disabled, run }] (without the pack
// service: a 导出 › page of the formats, 加密导出 last), manageSaves(), attach() }.
function TavernCardMenu({ card, actions, organization, close, detail }) {
  const h = React.createElement, ui = packUi, [page, setPage] = React.useState('main');
  const item = (label, onClick, props) => h(ui.MenuItem, Object.assign({ disabled: organization.disabled, onClick: () => { close(); onClick(); } }, props), label);
  const sub = (label, to) => h(ui.MenuItem, { disabled: organization.disabled, onClick: () => setPage(to) },
    h('span', { className: 'dsh-tavern-card-menu-label' }, label), h('span', { 'aria-hidden': true, className: 'dsh-tavern-card-menu-more' }, '›'));
  if (page === 'tags') return h('div', { className: 'dsh-tavern-card-menu-tags' },
    organization.tagChecklist(card, { title: (globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签"), onBack: () => setPage('main') }));
  if (page === 'export') return h(React.Fragment, null,
    h(ui.MenuItem, { onClick: () => setPage('main') }, (globalThis.__dshTavernT?.("cardActions.7528161f") ?? "‹ 导出")),
    detail.exportFormats.map(format => h(ui.MenuItem, { key: format.label, disabled: organization.disabled || format.disabled, onClick: () => { close(); format.run(); } },
      h('span', { className: 'dsh-tavern-card-menu-label' }, format.label), h('span', { className: 'dsh-tavern-card-menu-more' }, format.note))));
  if (detail) return h(React.Fragment, null,
    detail.exportFormats ? sub((globalThis.__dshTavernT?.("common.18889679") ?? "导出"), 'export') : item((globalThis.__dshTavernT?.("common.aa093cf6") ?? "导出…"), detail.exportCard),
    detail.manageSaves ? item((globalThis.__dshTavernT?.("common.92b0171a") ?? "管理存档…"), detail.manageSaves) : null,
    detail.attach ? item((globalThis.__dshTavernT?.("cardActions.d58df265") ?? "引用到对话"), detail.attach) : null,
    item((globalThis.__dshTavernT?.("cardActions.be8fccdd") ?? "另存副本"), () => actions.duplicate(card)),
    item(card.starred ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏"), () => organization.toggleStar(card)),
    actions.update ? item((globalThis.__dshTavernT?.("common.d9db02d0") ?? "更新"), () => actions.update(card)) : null,
    item((globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), () => actions.remove(card), { danger: true }));
  return h(React.Fragment, null,
    item((globalThis.__dshTavernT?.("common.18889679") ?? "导出"), () => actions.exportCard(card)),
    item((globalThis.__dshTavernT?.("cardActions.be8fccdd") ?? "另存副本"), () => actions.duplicate(card)),
    item((globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名"), () => actions.rename(card)),
    actions.uploadCover ? item('上传封面…', () => actions.uploadCover(card)) : null,
    sub((globalThis.__dshTavernT?.("common.ae0a7afe") ?? "标签"), 'tags'),
    item(card.starred ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏"), () => organization.toggleStar(card)),
    actions.select ? item((globalThis.__dshTavernT?.("common.70b20820") ?? "选择"), () => actions.select(card.path)) : null,
    actions.update ? item((globalThis.__dshTavernT?.("common.d9db02d0") ?? "更新"), () => actions.update(card)) : null,
    item((globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), () => actions.remove(card), { danger: true }));
}
