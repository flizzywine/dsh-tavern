'use strict';
function createStageControls() {
// The stage's real key bindings (the window keydown handler in GalStage, the held Ctrl and galStageShortcut's F12):
// [label, key, action, cap]. One table: the first-run key list shows label / key; a skin's key hints (art.buttons.*.hint,
// stage-skin-buttons.js) show the action's cap (the key's name on a key cap: 按住 Ctrl -> Ctrl).
// V replays the line's voice.
const GAL_SHORTCUTS = [[(globalThis.__dshTavernT?.("common.4afad877") ?? "自动"), 'A', 'auto'], [(globalThis.__dshTavernT?.("transfer.31a98593") ?? "跳过"), (globalThis.__dshTavernT?.("stageControls.4fc1bb0a") ?? "按住 Ctrl"), 'skip', 'Ctrl'], [(globalThis.__dshTavernT?.("stageControls.bb0e7e01") ?? "隐藏"), 'H', 'hide'], [(globalThis.__dshTavernT?.("common.9d53d63b") ?? "履历"), 'L', 'backlog'], [(globalThis.__dshTavernT?.("voice.5f178498") ?? "重播配音"), 'V', 'replay'], [(globalThis.__dshTavernT?.("common.70824562") ?? "菜单"), 'Esc', 'menu'], [(globalThis.__dshTavernT?.("common.2e190570") ?? "重新生成"), 'G', 'regenerate'], [(globalThis.__dshTavernT?.("stageControls.9befa80a") ?? "回聊天"), 'F12', 'exit']];
// The card pages' keys (options.pages: a page with a shortcut) sit where 状态 was, after 履历; a card without such pages has none.
function galShortcuts(options) {
    const pages = (options?.pages || []).filter(page => page.shortcut).map(page => [page.label, page.shortcut.toUpperCase(), 'page:' + page.id]);
    return [...GAL_SHORTCUTS.slice(0, 4), ...pages, ...GAL_SHORTCUTS.slice(4)];
}
// The page a stage entry from text mode opens (null: none). fresh: the chat has no player message yet, so its initial page
// opens even with 跳过标题页 on. Otherwise the skip switch leaves the stage at its latest round; else the first non-initial showOn page.
// A fresh chat of a card with an opening page (opening: true) is not set up yet: with no title page to show (none, or
// skipped) the entry opens that page.
function stageEnterPage({ pages, fresh, skip }) {
    const entering = (pages || []).filter(page => page.showOn?.event === 'stage-enter');
    if (fresh) { const initial = entering.find(page => page.initial === true); if (initial) return initial.id; }
    const title = skip ? null : entering.find(page => page.initial !== true);
    if (title) return title.id;
    return fresh ? (pages || []).find(page => page.opening === true)?.id ?? null : null;
}
// G: presses the turn-end menu's 重新生成 badge (gal-choices.js) when it is on screen and can act -
// the key follows the control's own rule (hidden while the choices generate, disabled while the stage is busy).
function galPressRegenerate(root) {
    const control = root?.querySelector?.('.fork-gal-choices [data-action="regenerate"]');
    if (!control || control.disabled || !control.getClientRects().length) return false;
    control.click();
    return true;
}
const GAL_KEY_CAPS = Object.fromEntries(GAL_SHORTCUTS.map(([, key, action, cap]) => [action, cap || key]));

// the classic control row is 自动 / 跳过 / 隐藏 / 上一页 / 履历 / ≡
// (设置 and 返回主页面 are menu items, ✕ is in the top bar). Phones (the one stage breakpoint, 640px - the skin art, the
// CONFIG compact layout and this row share it) keep four 44 px targets: 自动 / 跳过 / 履历 / ≡; hiding the box is right click /
// long press or H, the previous page ← or the backlog.
const GAL_CONTROLS_FULL = ["auto", "skip", "eye-off", "chevron-left", "backlog", "menu"];
const GAL_CONTROLS_NARROW = ["auto", "skip", "backlog", "menu"];

function galControlIds(narrow) { return narrow ? GAL_CONTROLS_NARROW : GAL_CONTROLS_FULL; }
// a row drawn from the skin's icons (quickMenu.icons) shows hide and back only with an
// icon of their own (their keys - H / right click, ← / PageUp - stay); every other control keeps the engine's icon if unset.
function galControlDrawn(id, skin) {
    const icons = skin?.resolvedControlIcons;
    return !icons || !(id === "eye-off" || id === "chevron-left") || Boolean(icons[GAL_CONTROL_ACTIONS[id]]);
}
// The action each control-row icon performs (data-action on every on-stage control: the row, the folded menu control, a skin's
// drawn buttons), read by the mechanical skin check (bin/lib/stage-action-homes.mjs).
const GAL_CONTROL_ACTIONS = { "eye-off": "hide", "chevron-left": "back" };
// Every on-stage SKIP control - the control row's and a skin's drawn button (stage-skin-buttons.js) - is
// [data-action="skip"]: its own press toggles skip instead of only stopping it (SKIP stayed on).
const GAL_SKIP_CONTROL = '[data-action="skip"]';
// one place decides where 自动 / 跳过 / 履历 live. A skin with a folded quick menu
// (quickMenu.layout capsule / orb) has no control row; its drawn buttons (art.buttons) stand at every width, on phones in a
// touch-sized unit (theme.css「stage skin: art」 手机版 SKIP / LOG 不是 fallback). The Esc menu lists exactly the actions with no home on screen;
// 履历 is not one of them - it is always a menu row (gal-menu.js), also beside a drawn LOG button.
const GAL_MENU_ACTIONS = ["auto", "skip"];
function galActionHomes(skin, narrow) {
    const fold = skin && (skin.quickMenu?.layout === "capsule" || skin.quickMenu?.layout === "orb") ? skin.quickMenu.layout : null;
    const row = fold ? [] : galControlIds(narrow).map(id => GAL_CONTROL_ACTIONS[id] || id);
    const drawn = skin?.resolvedArt?.buttons.map(button => button.action) || [];
    const onStage = new Set([...row, ...drawn, ...(fold ? ["menu"] : [])]);
    // declared: the skin's own art.buttons, resolved or not - the stage root carries them (data-skin-buttons) so the real-stage
    // check (stage screenshots) catches drawn buttons that silently failed to resolve and left their actions to the menu.
    // A mode's skin without buttons of its own keeps the stage skin's controls (useStageSkin `controls`): those are declared.
    return { fold, row, drawn, declared: skin?.resolvedArt?.controls?.declared || Object.keys(skin?.art?.buttons || {}), menu: GAL_MENU_ACTIONS.filter(id => !onStage.has(id)) };
}
// Consume wheel notches, never queue a burst for later. A gesture is quiet for 300ms; its first downward
// action (finish the line, else the next page) locks the rest of that gesture, even if typing completes.
function galWheelDecision(previous, event) {
    const now = event.now, dy = Number(event.deltaY);
    if (!Number.isFinite(dy) || !dy) return { state: previous, action: 'none' };
    const direction = Math.sign(dy);
    const fresh = !previous || previous.direction !== direction || now - previous.lastEvent >= 300 || now < previous.lastEvent;
    const state = fresh ? { direction, lastEvent: now, delta: 0, used: false } : { ...previous, lastEvent: now };
    const pixels = Math.abs(dy) * (event.deltaMode === 1 ? 100 / 3 : event.deltaMode === 2 ? 100 : 1);
    state.delta += pixels;
    if (state.delta < 100) return { state, action: 'none' };
    state.delta %= 100;
    // upward wheel opens the log; keys and the Back control still page back.
    if (direction < 0) return { state, action: 'backlog' };
    if (state.used) return { state, action: 'none' };
    state.used = true;
    return { state, action: event.typed && !event.hidden ? 'advance' : 'finish' };
}

return {wheel:galWheelDecision, actionFor:id => GAL_CONTROL_ACTIONS[id] || id, shortcuts:galShortcuts, keyCaps:GAL_KEY_CAPS, skipSelector:GAL_SKIP_CONTROL, actionHomes:galActionHomes, ids:galControlIds, drawn:galControlDrawn, pressRegenerate:galPressRegenerate, stageEnterPage};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageControls};
