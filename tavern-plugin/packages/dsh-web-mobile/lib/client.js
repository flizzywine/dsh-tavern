window.__ModuleLoader__.load({ id: "dsh-web-mobile", factory: (require) => {
var module = { exports: {} };
var exports = module.exports;
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// tavern-plugin/packages/dsh-web-mobile/src/client/index.tsx
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(index_exports);

// tavern-plugin/packages/dsh-web-mobile/src/client/core/icon-compat.ts
var primitives = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);
var missingIcon = () => null;
var pickIcon = (names) => {
  const table = primitives;
  for (const name of names) {
    const found = table[name];
    if (found !== void 0) return found;
  }
  return missingIcon;
};
var IconPanelLeft = pickIcon(["IconPanelLeftOutlineRegular"]);
var IconFolderOpen = pickIcon(["IconFolderOpenOutlineRegular"]);

// tavern-plugin/packages/dsh-web-mobile/src/client/platform/frame.ts
function findFrame() {
  return document.querySelector("[data-shell-overlay]")?.parentElement ?? null;
}
var frameCache = null;
function getFrame() {
  const cached = frameCache;
  if (cached !== null && cached.isConnected && cached.getAttribute("data-mobile-nav") === "frame") {
    return cached;
  }
  const marked = document.querySelector('[data-mobile-nav="frame"]');
  const found = marked ?? findFrame();
  frameCache = found;
  return found;
}
function getDrawer() {
  const frame = getFrame();
  if (frame === null) return null;
  const column = frame.querySelector('[class*="_sidebarCol"]');
  return column instanceof HTMLElement ? column : null;
}
function getRightDrawer() {
  return document.querySelector("[data-sidebar-right-panel]:not([hidden], [hidden] *)");
}
function foreignModalOpen() {
  const modals = document.querySelectorAll('[aria-modal="true"]');
  if (modals.length === 0) return false;
  const drawer = getDrawer();
  if (drawer === null) return true;
  for (const modal of modals) if (!drawer.contains(modal)) return true;
  return false;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/components/open-files-panel.ts
var HOST_FILES_OPENER = "[data-sidebar-right-expand]";
var HOST_FILES_CLOSER = "[data-sidebar-right-toggle]";
function openFilesPanel(doc = document, _frame = getFrame()) {
  const root = typeof document !== "undefined" && doc === document ? getRightDrawer() ?? doc : doc;
  const closer = root.querySelector(HOST_FILES_CLOSER);
  const opener = root.querySelector(HOST_FILES_OPENER);
  const openerUsable = typeof opener?.click === "function" && opener.disabled !== true;
  const hostControl = openerUsable ? opener : closer;
  if (typeof hostControl?.click === "function") {
    hostControl.click();
    return true;
  }
  return false;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/components/MobileNavToggle.tsx
var import_jsx_runtime = require("react/jsx-runtime");
function MobileNavToggle({ toggleSidebar, t }) {
  const toggleExplorer = () => {
    openFilesPanel();
  };
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        type: "button",
        "data-mobile-nav": "toggle",
        "aria-label": t("open"),
        title: t("open"),
        onClick: () => toggleSidebar(),
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(IconPanelLeft, { size: 16 })
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        type: "button",
        "data-mobile-nav": "files",
        "aria-label": t("files"),
        title: t("files"),
        onClick: toggleExplorer,
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(IconFolderOpen, { size: 16 })
      }
    )
  ] });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/styles/base.css.ts
var BASE_CSS = `
/* ---------- motion tokens (one table for every duration / curve / scale) ----------
   Values mirror dsh-go's AppMotion table (app/lib/ui/theme/motion.dart:20-45):
   press 90ms / quick 160ms / standard 240ms / collapse 280ms / sheetIn 380ms,
   std cubic-bezier(.4,0,.2,1), glide cubic-bezier(.32,.72,0,1). Host twins
   (--dsh-motion-dur-*) win when the host ships them, so the mobile shell and
   the desktop shell share one rhythm instead of two drifting ones.
   The reduced-motion switch flips the whole table in ONE place: the OS
   preference through the media query, the in-app toggle through the host's
   single source of truth :root[data-dsh-motion="reduced"] (written by
   src/client/gal-stage.js:80-81, exposed as window.__dshTavernMotion). */
:root {
  --dsh-ui-motion-dur-press: 90ms;
  --dsh-ui-motion-dur-instant: var(--dsh-motion-dur-instant, 120ms);
  --dsh-ui-motion-dur-fast: var(--dsh-motion-dur-fast, 160ms);
  --dsh-ui-motion-dur-base: var(--dsh-motion-dur-normal, 240ms);
  --dsh-ui-motion-dur-slow: 280ms;
  --dsh-ui-motion-dur-sheet-in: 380ms;
  --dsh-ui-motion-dur-sheet-out: 260ms;
  --dsh-ui-motion-ease-standard: var(--dsh-motion-ease-inout, cubic-bezier(.4, 0, .2, 1));
  --dsh-ui-motion-ease-decel: cubic-bezier(0, 0, .2, 1);
  --dsh-ui-motion-ease-glide: cubic-bezier(.32, .72, 0, 1);
  --dsh-ui-motion-press-scale: .97;
  --dsh-ui-motion-press-scale-icon: .94;
  --dsh-ui-motion-press-scale-row: .985;
  --dsh-ui-motion-tap-min: 44px;
}
@media (prefers-reduced-motion: reduce) {
  :root {
    --dsh-ui-motion-dur-press: 0ms;
    --dsh-ui-motion-dur-instant: 0ms;
    --dsh-ui-motion-dur-fast: 0ms;
    --dsh-ui-motion-dur-base: 0ms;
    --dsh-ui-motion-dur-slow: 0ms;
    --dsh-ui-motion-dur-sheet-in: 0ms;
    --dsh-ui-motion-dur-sheet-out: 0ms;
    --dsh-ui-motion-press-scale: 1;
    --dsh-ui-motion-press-scale-icon: 1;
    --dsh-ui-motion-press-scale-row: 1;
  }
}
:root[data-dsh-motion="reduced"] {
  --dsh-ui-motion-dur-press: 0ms;
  --dsh-ui-motion-dur-instant: 0ms;
  --dsh-ui-motion-dur-fast: 0ms;
  --dsh-ui-motion-dur-base: 0ms;
  --dsh-ui-motion-dur-slow: 0ms;
  --dsh-ui-motion-dur-sheet-in: 0ms;
  --dsh-ui-motion-dur-sheet-out: 0ms;
  --dsh-ui-motion-press-scale: 1;
  --dsh-ui-motion-press-scale-icon: 1;
  --dsh-ui-motion-press-scale-row: 1;
}

/* ---------- base control styles (rendered at any width, hidden where unused) ---------- */

[data-mobile-nav="toggle"],
[data-mobile-nav="files"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
  /* 44px 触控热区（2026-10-25 owner 指定）：盒子保持 28×28（观感与顶栏行高不变），
     命中区由下面的透明 ::after 外扩 8px 拿到 44×44。锚点必须是按钮自己，所以这里
     补 position:relative。 */
  position: relative;
  -webkit-tap-highlight-color: transparent;
}
/* 悬停反馈只给真有指针的设备：手机上没有 hover，Chromium 会把点击后的 :hover
   粘住，图标一直是一块灰底 —— 这就是「粘滞 hover」。按下反馈由 :active 单独承担，
   触屏观感不变。 */
@media (hover: hover) {
  [data-mobile-nav="toggle"]:hover,
  [data-mobile-nav="files"]:hover {
    background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, .06));
  }
}
[data-mobile-nav="toggle"]:active,
[data-mobile-nav="files"]:active {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, .06));
}
/* 顶栏两端各一颗，中间隔着标题，不与任何控件相邻，可以对称外扩。 */
[data-mobile-nav="toggle"]::after,
[data-mobile-nav="files"]::after {
  content: '';
  position: absolute;
  inset: -8px;
}
[data-mobile-nav="toggle"]:focus-visible,
[data-mobile-nav="files"]:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #4f6ef7);
  outline-offset: 1px;
}

/* ---------- popover band above the open drawer (mobile only) ----------
   The host portals its menus to <body> as position: fixed with z-index 1100,
   while the drawer column carries 1300 and our backdrop 1250. A menu opened
   from inside the drawer therefore painted UNDER both: measured 2026-09-14 at
   390px on the session row's ⋯ menu — menu rect [160,454,218,168] z1100, and
   elementFromPoint at its centre AND at both of its ends returned drawer
   elements, so the whole menu was unreachable and the row could not be
   renamed/forked/archived/deleted from the phone (the second half of the
   owner's report: the popup the ⋯ opens is pressed under the drawer).
   The raise is gated on the open drawer: our backdrop makes that the only
   state in which a menu can be opened from the drawer, so the closed-drawer
   and desktop stacks keep the host's own ordering.
   The plugin's own confirm card sits in the same band: it mounts on
   document.body (NOT in the frame — see session-menu.ts, which appends the
   backdrop and the card there so the third-party dismiss shim's capture-phase
   click chain cannot swallow its buttons) and carried the base z 55/56, so the
   drawer covered its left 272px (measured: elementFromPoint inside that band hit
   the drawer's own button, and the confirm card is 358px wide starting at x=8). */
@media (max-width: 1023px) and (pointer: coarse) {
  body[data-mobile-nav-drawer-open] [role="menu"] {
    z-index: var(--dsh-z-mobile-overlay, 1400) !important;
  }
  /* Host modal dialogs (workspace rename, and any future dialog of the same
     shape) portal to a direct body child that carries the stacking context:
     body > div { position: fixed; z-index: 1000 } wrapping
     [role="dialog"][aria-modal="true"] (inner z-index: 1 — raising the dialog
     itself is useless, it only sorts inside that root).
     NOTE (2026-09-23): the hashes once recorded here (_root_w1urq_2 /
     _dialog_w1urq_22) are gone from both 0.1.7-alpha.1 and alpha.2, so this
     comment anchors on the SHAPE only — which is what the rule below already
     matches. Do not reintroduce a hash here without re-measuring.
     Measured 2026-09-19: with the drawer open (column z 1300) the workspace
     Rename dialog sat entirely under it and needed the drawer closed first.
     Raise the portal root, not the dialog.
     GATE (2026-09-25, real device; re-anchored 2026-11-08): the gate follows
     the dim, NOT the drawer-open marker. Marker and paint disagree for the
     whole close transition — the dim fades over .28s with the column, the
     column transitions .28s (layout.css.ts) and React swaps the pane subtree
     ~200ms late — so a marker-gated raise went dark inside that window and
     the drawer band covered any open modal. Measured on the reporter's phone
     (Android 16 WebView) with the shortcut modal open: forcing
     data-sidebar-collapsed dropped this root 1400 -> 1000 and made
     elementsFromPoint(0.85w, .30h) return the dim — rgba(0,0,0,.45) over the
     modal's white = luminance 141, matching the recording (140 behind a 280px
     drawer edge). That is the "快捷键弹层抽搐/闪" report: a ~200-280ms dark
     frame with the drawer over the shortcut modal, not a compositing tear.
     The dim is painted by the frame's ::after now, so the trigger is
     [data-active] on our hit target: set exactly while the dim paints and
     released BAND_RELEASE_MS (one fade + the old 60ms slack, see
     drawer-layer.ts) after the marker flips — that slack keeps the
     raise past the ~200-280ms subtree swap above. With no active backdrop the
     host's own ordering stands (a menu opened inside a modal still sorts above
     it). Our own delete backdrop matches this rule too since the 2026-09-24
     centered rework (its direct child card carries role=dialog) — harmlessly:
     it sets the same 1400 the dedicated rule below sets. */
  body[data-mobile-nav-modal-band]
    > div:has(> [role="dialog"][aria-modal="true"]) {
    z-index: var(--dsh-z-mobile-overlay, 1400) !important;
  }
  [data-mobile-nav="delete-dialog-backdrop"] {
    z-index: var(--dsh-z-mobile-overlay, 1400) !important;
  }
  [data-mobile-nav="delete-dialog"] {
    z-index: calc(var(--dsh-z-mobile-overlay, 1400) + 1) !important;
  }
  /* dsh-usage-stats portals its panel to <body> as position: fixed with
     z-index 100 (desktop-designed; the drawer does not exist there). With our
     drawer open (column z 1300) the「用量/余额」panel sat under it: measured
     2026-09-20 at 390px — panel rect [12,91,366,625] z100 vs drawer 280px wide
     z1300, and elementFromPoint at the panel's centre AND its left corners
     returned drawer elements, so only a ~98px strip on the right stayed
     reachable. The plugin also unmounts the panel when the drawer closes
     (Escape-linked dismissal) and the badge only renders in the open drawer,
     so the open-drawer gate covers the panel's only reachable state; the
     closed-drawer and desktop stacks keep the plugin's own ordering. */
  body[data-mobile-nav-drawer-open]
    [data-usage-stats-panel] {
    z-index: var(--dsh-z-mobile-overlay, 1400) !important;
  }
  /* AppFrame overlayLayer band — the class self-fix of our own layering
     contract (NOT a per-plugin adaptation): plugin and host sheets portal
     INTO the AppFrame overlay layer (position: absolute; z-index 20 — its
     own stacking context), so no z-index on a sheet itself can out-rank the
     drawer column's 1300 in the root context, and every sheet opened from
     the drawer landed behind it. Measured 2026-09-22 at 390px with the
     drawer open: a probe sheet inside the layer stayed hit-blocked by
     drawer elements at z auto AND z 9999 alike, and only raising the layer
     ROOT revealed it (elementFromPoint). Raise the stacking root, not the
     children — the same shape as the dialog portal-root raise above. The
     body-ported bands keep their own raises (menus 1100, dialog root 1000,
     usage-stats panel 100): each is a per-surface adaptation patch for a
     portal OUTSIDE this layer. Closed-drawer and desktop stacks keep the
     host's own ordering. */
  body[data-mobile-nav-drawer-open]
    [class*="_overlayLayer"] {
    z-index: var(--dsh-z-mobile-overlay, 1400) !important;
  }
  /* 0.1.7 fullscreen sidebar panels (the sidebar terminal / files / preview /
     browser tabs) state the dockkit cell at z 40 — the host sets
     --dsh-dockkit-dock-layer: 40 on .panel[data-sidebar-right-panel=fullscreen]
     — which outranks the
     host's own overlay layer (20) and our FAB (21). Measured 2026-09-23 at
     390px with the terminal panel open: elementFromPoint at the FAB's centre
     returned a panel child, and a real tap on it left the drawer closed — the
     phone lost its only way back to navigation (the FAB is the screen's only
     control once a panel owns the main area, see drawer-layer.ts).
     Raise OUR two surfaces for that state, the same "raise the root, not the
     children" shape as above; the FAB stays in the below-the-drawer band (55)
     so an open drawer keeps covering it. Gate on the open attribute: the
     presentation attribute alone survives a closed panel. Closed-panel,
     docked-panel (dock layer 10) and desktop stacks keep the host's order. */
  [data-mobile-nav="frame"][data-mobile-nav-right-open] [data-mobile-nav="fab"] {
    z-index: 55 !important;
  }
  [data-mobile-nav="frame"][data-mobile-nav-right-open]
    [class*="_overlayLayer"] {
    z-index: var(--dsh-z-mobile-overlay, 1400) !important;
  }
}

/* ---------- touch press feedback (mobile + hover: none only) ----------
   Android WebView paints its own translucent blue tap highlight
   (-webkit-tap-highlight-color default) over every tapped control. The
   property is inherited and no host package sets it on descendants (grep of
   dsh-client-ui-* bundles, 2026-10), so transparent on html/body clears it
   page-wide; the explicit transparent values on our own controls above stay
   as the desktop-width fallback. In its place the UI gives its own pressed
   state: an inset box-shadow tint (paint-only, no layout, does not fight a
   host background) in the host's interactive-bg-active colour, which the
   theme defines for both light and dark. Every selector sits in :where(), so
   (0,0,0) loses to any host or plugin rule that styles the element itself —
   aria-selected / aria-pressed / own :active states keep their look — and
   :focus-visible outlines are untouched. Desktop and narrow mouse windows
   never enter this block (MOBILE_QUERY + hover: none). */
@media (max-width: 1023px) and (pointer: coarse) {
  /* The system tap highlight is dropped for EVERY touch-primary width, not only
     for (hover: none): hybrid laptops and Android-x86 tablets report a coarse
     pointer WITH hover, and Chromium paints the blue blob there as well. */
  html,
  body {
    -webkit-tap-highlight-color: transparent;
  }
  @media (hover: none) {
    /* Pressable set — widened in 2026-12: switch/checkbox/radio, summary,
       label and focusable non-button nodes were clickable but silent. The
       tint (below) stays the safe signal; the scale is the moving one. */
    /* No transition on the resting state — deliberately (2026-12). A
       transition list here would REPLACE the host's own list on every button
       (the host ships a background-color .1s / color .1s transition on its
       buttons), so the host's hover/selected fades would snap. The press
       scale therefore animates only while the finger is down (the transition
       lives in the :active rule below) and returns instantly on release —
       which is also what the owner asked for on 2026-11-05: 「按下当帧就到位」
       beats a fade-in that the next UI change interrupts. */
    :where(button, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="option"], [role="tab"], [role="treeitem"], [role="switch"], [role="checkbox"], [role="radio"], a[href], summary, label, [tabindex]:not([tabindex="-1"])):where(:active):where(:not(:disabled, [aria-disabled="true"], [aria-selected="true"], [aria-pressed="true"], [aria-checked="true"])) {
      /* 按下当帧就到位（2026-11-05 真机：点账户行开菜单时「开启没有反馈、再点关掉
         才有灰色」——0.12s 的淡入还没画出来，菜单就把指针状态打断了）。
         Tint is painted instantly and never transitioned: box-shadow is not a
         composited property, so the old .12s fade cost a repaint of the whole
         box on every release. The scale carries the motion instead. */
      box-shadow: inset 0 0 0 100vmax var(--dsw-alias-interactive-bg-active, color-mix(in srgb, currentColor 8%, transparent));
      scale: var(--dsh-ui-motion-press-scale);
      transition: scale var(--dsh-ui-motion-dur-press) var(--dsh-ui-motion-ease-decel);
    }
    /* Rows and menu items are wide — the full .97 reads as a jump on a
       full-width row, so they take the lighter row scale (dsh-go uses .985
       for its session rows). */
    :where([role="treeitem"], [role="option"], [role="menuitem"], [role="menuitemradio"]):where(:active):where(:not(:disabled, [aria-disabled="true"], [aria-selected="true"], [aria-pressed="true"], [aria-checked="true"])) {
      scale: var(--dsh-ui-motion-press-scale-row);
    }
    /* 嵌套按压：行里已有可点元素被按下时，行自己不再缩放（否则父子 scale
       叠乘）。Chromium 里 :has(:active) 的通用写法不匹配，列出具体类型。 */
    :where([role="treeitem"], [role="option"], [role="menuitem"], [role="menuitemradio"]):where(:active):where(:has(button:active, input:active, label:active, a[href]:active, summary:active, [role="button"]:active, [role="switch"]:active, [role="checkbox"]:active, [role="radio"]:active, [role="option"]:active, [role="tab"]:active, [role="treeitem"]:active, [role="menuitem"]:active, [role="menuitemradio"]:active, [tabindex]:not([tabindex="-1"]):active)) {
      scale: 1;
    }
    /* Icon-only buttons (a lone svg child, or a button that carries only an
       aria-label) shrink a touch more — they have no other moving part. */
    :where(button:has(> svg:only-child), button[aria-label]:not(:has(> span, > div))):where(:active):where(:not(:disabled, [aria-disabled="true"])) {
      scale: var(--dsh-ui-motion-press-scale-icon);
    }
    /* Popover hosts keep their geometry: a non-none scale gives
       position:fixed descendants a new containing block, and the host hangs
       its menus/panels inside their trigger (see the header-chip note in
       layout.css.ts). They keep the tint, they do not move.
       The gate is the ARIA attribute the trigger itself carries
       (aria-haspopup / aria-expanded) — NOT its position in the header. A
       2026-12 real-app probe caught the header-scoped version swallowing the
       drawer toggle and the Files button too, which then pressed with no
       scale at all. */
    :where([aria-haspopup], [aria-expanded]):where(:active) {
      scale: 1;
    }
    /* 例外（2026-10-20，店主）：头部那两颗芯片不要按压反馈。
       症状：点「智能体团队」图标开面板、再点它关闭时，图标周围闪一块浅灰
       （:active 的 inset 填充 + 图标缩到 .96）；「子智能体 / N 个子代理」芯片同样。
       为什么要去掉：这两颗**开启态本来就有宿主自己的反馈** —— 团队图标打开时变粗，
       子代理芯片右侧有 chevron；按压灰圈和它们说的是同一件事，等于两份反馈叠在
       一起，功能重复。加上两颗平时没有底色，整块浮灰在浅色壁纸上像一块脏。所以
       只给它们清掉，其它按钮（抽屉行、菜单项、标签页、回形针等）的按压反馈原样保留。
       两个标记都是宿主稳定的 data-*（不是哈希类）；宿主换标记时本块惰性失效，
       届时按新标记改选择器即可，不必连带改上面两条通用规则。 */
    [data-team-action] > button:active,
    [data-dsha-lineage-trigger]:active {
      box-shadow: none;
      scale: 1;
    }
  }
}

/* Floating fallback button (hero / blank phases without a session header).
   Top aligns with the session header's toggle row (that row sits 12px below
   the frame's safe-area padding); when the client has set viewport-fit=cover
   the safe-area inset moves it below the notch too. */
[data-mobile-nav="fab"] {
  position: absolute;
  top: calc(var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) + 12px);
  left: 10px;
  z-index: 21;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .12));
  border-radius: 50%;
  background: var(--dsw-alias-button-floating-fill, #ffffff);
  color: var(--dsw-alias-label-primary, inherit);
  cursor: pointer;
  box-shadow: 0 2px 12px rgba(0, 0, 0, .18);
  -webkit-tap-highlight-color: transparent;
  transition: scale var(--dsh-ui-motion-dur-instant) var(--dsh-ui-motion-ease-standard);
}
/* 按压反馈（2026-12）：FAB 之前只有 :hover，手机上等于完全没反馈。 */
[data-mobile-nav="fab"]:active {
  scale: var(--dsh-ui-motion-press-scale-icon);
  transition: scale var(--dsh-ui-motion-dur-press) var(--dsh-ui-motion-ease-decel);
}
/* 44px 热区：38×38 的悬浮球外扩 3px。 */
[data-mobile-nav="fab"]::after {
  content: '';
  position: absolute;
  inset: -3px;
}
@media (hover: hover) {
  [data-mobile-nav="fab"]:hover {
    background: var(--dsw-alias-button-floating-hover, rgba(0, 0, 0, .08));
  }
}
[data-mobile-nav="fab"]:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #4f6ef7);
  outline-offset: 2px;
}

/* Conversation jump keys (#299): 30px faces hug the right side of 44px
   hit boxes. Keep the reveal slide shorter than the right gutter. */
[data-mobile-nav="chat-jump"] {
  position: absolute;
  right: calc(3px + var(--dsha-safe-area-inset-right, env(safe-area-inset-right, 0px)));
  z-index: 21;
  display: flex;
  flex-direction: column;
  transform: translate(var(--mobile-nav-chat-jump-shift, 1px), -50%);
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--dsh-ui-motion-dur-base) var(--dsh-ui-motion-ease-standard), transform var(--dsh-ui-motion-dur-base) var(--dsh-ui-motion-ease-standard);
}
[data-mobile-nav="chat-jump"][data-mobile-nav-available] {
  visibility: visible;
}
[data-mobile-nav="chat-jump"][data-mobile-nav-available][data-mobile-nav-shown="1"] {
  --mobile-nav-chat-jump-shift: 0px;
  opacity: 1;
  transition-duration: var(--dsh-ui-motion-dur-fast);
}
[data-mobile-nav="chat-jump"][data-mobile-nav-available][data-mobile-nav-shown="1"] > button {
  pointer-events: auto;
}
[data-mobile-nav="chat-jump"] > button {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  box-sizing: border-box;
  padding: 0 0 0 14px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, inherit);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
[data-mobile-nav="chat-jump"] > button::before {
  content: '';
  position: absolute;
  inset: 7px 0 7px 14px;
  border: 1px solid var(--dsw-alias-border-l1, color-mix(in srgb, CanvasText 10%, transparent));
  border-radius: var(--dsw-radius-sm, 8px);
  background: var(--dsw-alias-button-floating-fill, color-mix(in srgb, CanvasText 5%, Canvas));
}
[data-mobile-nav="chat-jump"] > button:active:not(:disabled)::before {
  background: var(--dsw-alias-button-floating-hover, ButtonFace);
}
@media (prefers-reduced-motion: reduce) {
  [data-mobile-nav="chat-jump"] {
    transform: translateY(-50%);
    transition-property: none;
  }
}
:root[data-dsh-motion="reduced"] [data-mobile-nav="chat-jump"] {
    transform: translateY(-50%);
    transition-property: none;
  }

[data-mobile-nav="chat-jump"] > button > svg {
  position: relative;
  width: 16px;
  height: 16px;
}
/* 到头了的那颗键置灰：按下去没反应比看不到更糟。 */
[data-mobile-nav="chat-jump"] > button:disabled {
  opacity: .38;
  cursor: default;
}
[data-mobile-nav="chat-jump"] > button:focus-visible {
  outline: 2px solid var(--dsw-alias-state-business-primary, #4f6ef7);
  outline-offset: -4px;
}

@media (max-width: 1023px) and (pointer: coarse) {
  /* @patch
     id: chat-jump-native-tail-parking
     for: dsh-client-ui-chat 的独立回底圆钮 button[class*="_toBottom"]
     why: 四键可用时合并回底入口；只隐藏，原来的节点与跟随动作仍归宿主。
       两处「后代」而非「子代」是刻意的：宿主把 scrollBody 经 conversation.hero.frame
       这个 hoc 槽路由，brand-official 的 PixelWhale 又给它套了一层 display:contents
       的 div，于是 scrollBody 既不是 content 的子代、四键也不可能成为 content 的兄弟。
       写成子代组合器时这条补丁在真机上恒不命中，而四键挂载失败把症状掩盖了
       （issue #299）。四键由本插件挂在 content 自己的直接子位，:has() 仍收在本会话
       content 内，越界面只有「同一 content 里有没有四键」这一个条件。
     until: 宿主提供可复用的回底入口或四键不再代理此动作。
     test: tests/chat-jump.test.ts
  */
  [data-conversation-content]:has([data-mobile-nav="chat-jump"][data-mobile-nav-available]) [data-conversation-scroll]:has([data-chat-flow]:not([hidden], [hidden] *)) button[class*="_toBottom"] {
    display: none !important;
  }
}

/* Drawer dim, painted by the frame's own pseudo-element.
   z 1250: 0.1.5 pins its native sidebarCol at z-index:1100 and paints mid
   layers up to that band; the dim must sit above the host stack (below the
   drawer's 1300) so it covers the content area on every host generation.
   Keep in sync with the drawer z in layout.css.ts.
   Device-only report (2026-11-08): tapping the blank area to close flashed the
   right side bright, from the second open/close cycle on. Bisect: no overlay
   task → no flash; any full-screen element that paints (or even just
   hit-tests with an interactive role) → flash. A ::after on the frame lives in
   the frame's existing paint tree, so there is no extra composited full-screen
   layer to be re-rastered when the drawer animates. The dim only animates
   opacity with fixed geometry, which the device compositor cannot flash. */
html [data-mobile-nav="frame"]::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: var(--dsh-z-sheet-backdrop, 1250);
  background: rgba(0, 0, 0, .45);
  opacity: 0;
  transition: opacity var(--dsh-ui-motion-dur-base) var(--dsh-ui-motion-ease-standard);
  pointer-events: none;
}
html [data-mobile-nav="frame"][data-mobile-nav-dim="1"]::after {
  opacity: 1;
}
@media (prefers-reduced-motion: reduce) {
  html [data-mobile-nav="frame"]::after {
    transition: none;
  }
}
:root[data-dsh-motion="reduced"] [data-mobile-nav="frame"]::after {
    transition: none;
  }

/* Hit target only: paints nothing, no interactive role/aria, no animation.
   The dim comes from the frame's ::after. */
[data-mobile-nav="hit"] {
  position: absolute;
  inset: 0;
  z-index: var(--dsh-z-sheet-backdrop, 1250);
  background: transparent;
  cursor: pointer;
  transition: none;
  -webkit-tap-highlight-color: transparent;
}
@keyframes dsh-web-mobile-fade {
  from { opacity: 0; }
  to { opacity: 1; }
}
/* Settings sheet entrance: the official dialog mounts with no animation at
   all, so it snaps in. A slight rise/scale reads as a proper sheet.
   No opacity arm (issue #124, 2026-09-25): checker scene 4 screencast caught
   the fade double-exposing the still-open drawer underneath the panel
   (frame a005) — sliding in fully opaque keeps the motion, drops the bleed. */
@keyframes dsh-web-mobile-sheet-in {
  from {
    transform: translateY(14px) scale(.98);
  }
  to {
    transform: none;
  }
}
/* Content-only rise for the full-screen settings panel (phone tier).
   The panel box itself is full-screen, so translating it exposes the layer
   underneath at the bottom edge (owner report 2026-11-05) and fading the
   mask double-exposed the still-open drawer (issue #124). Moving only the
   panel's own children keeps the edge and the mask untouched. */
@keyframes dsh-web-mobile-content-rise {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

`;

// tavern-plugin/packages/dsh-web-mobile/src/client/styles/layout.css.ts
var LAYOUT_CSS = `/* ---------- mobile-only layout (narrow viewport AND touch-primary pointer) ---------- */

@media (max-width: 1023px) and (pointer: coarse) {
  /* --- Phone chrome ---
     The system status bar stays visible (no fullscreen). Three adjustments
     make it behave:
     - touch-action: pan-y pinch-zoom kills double-tap-to-zoom (and the 300ms
       tap delay) while keeping vertical pan. Omitting pan-x (i.e. not using
       the manipulation alias) forbids HORIZONTAL pan on the root: a
       left-edge horizontal drag would otherwise be claimed by the browser as
       a pan (firing pointercancel) before the sidebar swipe layer can
       classify it. touch-action does not inherit and the behavior
       intersection stops at the first scroll container, so only touches
       landing directly on the root background are affected — inner
       horizontal scrolling of content containers is untouched. pinch-zoom is
       listed on purpose (#45): a bare pan-y also drops pinch, and then a
       zoom the browser applied by itself — iOS enlarges the viewport when a
       field under 16px takes focus — can no longer be undone by the user,
       so the app stays magnified until it is reopened or rotated. Two-finger
       zoom is also the WCAG 1.4.4 escape hatch and costs the gesture layer
       nothing: pinch is not a horizontal pan.
     - overscroll-behavior-x: none suppresses the browser's edge history
       navigation on the root scroller — Android Chrome claims a horizontal
       stroke that STARTS within its edge band (EDGE_WIDTH_DP=48dp,
       NavigationHandler.java) and navigates BACK, the exact gesture that
       opens the drawer ("页面直接返回上一页", 2026-08-29 user report). Only
       html/body count for this (Chromium issue 41483088: inner containers
       are ignored by the navigation path). iOS Safari's edge back-swipe has
       no CSS opt-out (WebKit bug 240183) — there the mitigation is the
       gesture layer's own rule: a drawer stroke is a RIGHTWARD drag, the
       opposite direction of the edge-back swipe, and since issue #268 a
       stroke may start at any x (no start zone to dodge the edge strip).
     - With the client's viewport-fit=cover, env(safe-area-inset-top) is the
       status bar / notch height; the rules below push the app content below
       it so the status bar never covers anything. Off notched phones (or in
       a normal browser tab where the layout viewport already sits below the
       status bar) the inset is 0 and nothing shifts. */
  html,
  body {
    touch-action: pan-y pinch-zoom !important;
    overscroll-behavior-x: none !important;
  }

  /* AppFrame: the drawer takes the sidebar column out of grid flow, so the
     remaining in-flow items (center, details) land in tracks 1..2: give the
     center every pixel and keep the details track at zero. The top padding
     clears the status bar / notch for every in-flow surface (session header,
     messages, composer); the absolutely-positioned drawer is unaffected (its
     containing block is the frame's padding box, i.e. still the frame top).
     box-sizing MUST be border-box: the official frame is height:100% of a
     100%-height body, and it is content-box by default, so the safe-area
     padding is ADDED on top of the full viewport height. The frame then grows
     to 100% + inset, the document itself becomes scrollable by exactly the
     inset, and the sticky composer seat (bottom:0 of the scroll body) lands
     below the visual viewport. Symptoms on a notched phone: the whole UI can
     be swiped up, the composer lifts off the bottom leaving a blank strip,
     and the newest message sits under the composer because the host's
     at-bottom follow scrolls its own scroll body, not the document. With
     border-box the padding is taken out of the 100% height instead, so the
     frame is exactly one viewport tall and the document never scrolls.

     The leading html element selector is load-bearing, not decoration: the
     third-party @linxin666/dsh-web-all sheet ships an equal-specificity
     !important grid-template-columns for this same element under
     (max-width: 768px), so without the extra element the winner is decided by
     which sheet happens to be injected later. Measured before and after with
     scripts/probes/cascade-conflict-probe.mjs: no computed value moves, the
     rule only stops depending on sheet order (audit D-5 option A). */
  /* ---------- the shell is exactly the VISIBLE band, and the document cannot
     scroll (2026-10-31) ----------
     Field dump, 402x684 iPhone with the keyboard up:

       META     vv=402x345@325  inner=402x359  scrollY=325  doc=402x684
       FRAME    [0,-325 402x684]

     The frame is still the full 684 while the visible band is 345 tall, so the
     document is scrollable by exactly the keyboard height — and something in the
     host scrolls it to that maximum (the Lexical caret helper's window.scrollBy
     is the known caller, issue #149). Once the document has scrolled 325px, the
     whole frame — composer included — sits 325px above the band. That is the
     real cause of 「输入框缩下去 / 跳下去」; every compensation applied downstream
     of it (transform, container height) was fighting the symptom, and the
     engine's numbers only looked self-inconsistent because the page had been
     scrolled underneath us.

     Fix at the source: size the shell to the visible band and take the document
     out of the scrolling business entirely. 「--dsha-mobile-visible-vh」 is
     maintained live by viewport-meta (min of innerHeight and the visual viewport height),
     so this follows the keyboard without any per-engine arithmetic; the app's own
     containers keep their scrolling. */
  /* overflow: hidden only stops the USER; the host's caret helper calls
     window.scrollBy, which still moves an overflow:hidden document. Field dump
     2026-10-31 11:44:50 (keyboard up): scrollY=92 with the shell at -92 while the
     visible band was [92, 437] — the shell's bottom edge sat at 253, so the lower
     184px of the band showed the page background under the composer. That is the
     owner's 「输入框被顶飞，看到底部的空白」. Locking the scroll from CSS via
     position: fixed on html broke the whole document paint on the owner's phone
     (2026-10-31 「炸了」), so the lock is done in JS instead — see
     effects/document-scroll-lock.ts. */
  html,
  body {
    height: 100% !important;
    overflow: hidden !important;
    overscroll-behavior: none !important;
    /* The shell now ends where the visible band ends, so while the keyboard is
       still animating there is a strip of body below it. Without this the strip
       is the browser's default white — read as "白屏" for the 1-2s the keyboard
       takes to rise. Paint it with the host's own page colour so the strip reads
       as the app, and the keyboard simply slides over it. */
    background: var(--dsw-alias-bg-base, #fff) !important;
  }
  html [data-mobile-nav="frame"] {
    box-sizing: border-box !important;
    position: relative !important;
    height: var(--dsha-mobile-visible-vh, 100%) !important;
    grid-template-columns: minmax(0, 1fr) 0 0 !important;
    /* 优先用 App 自己发布的 --dsha-safe-area-inset-top：它是「这个 WebView 实际被
       状态栏遮住多少」。env() 报的是屏幕刘海/状态栏高度，与 WebView 的摆放位置无关——
       App 内嵌浏览器把 WebView 放在自己的顶栏下面时，env() 仍是 38px，就让一次位、
       页头下面多出一条空白（2026-11-06 真机读数：framePad 38px）。App 没发布该变量时
       仍回退到 env()，行为不变。 */
    padding-top: var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) !important;
    /* Bottom safe area, symmetric with the top inset above. It MUST stay in
       this rule: box-sizing: border-box is the pair that makes the padding eat
       into the one-viewport height instead of adding scrollable overflow
       (pitfalls §safe-area — padding without border-box pushes the composer
       seat below the fold).
       Why we have to own it: the third-party @linxin666 sheet (the same one
       the grid-template-columns note above is about) ships this padding only
       under (max-width: 768px), and the host ships none at all, so 769-1023px
       touch devices had no bottom inset from either side and their content sat
       in the system-bar band (issue #193). In the <=768px band that sheet's
       declaration and this one are the same property with the same value, so
       they do not stack. */
    padding-bottom: var(--dsha-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) !important;
  }

  /* @patch
     id: shell-grid-drawer-mask
     for: dsh-client-ui-layout 0.2.2-rc.1 的 AppFrame（三列显式 grid-area + 原生 drawerMask 作为首个子元素）
     why: 本插件把侧栏绝对定位、只留一条 1fr 轨道；主列继承宿主写死的 1/2 会落在 0 宽轨道上（真机整页白屏），
          原生遮罩还会抢走所有 '> :first-child' 抽屉锚点。
     until: 宿主给移动壳提供独立的列轨道/标记，或不再在 frame 里插入首个子元素遮罩
     test: tests/css-rules.test.ts
  */
  /* 0.2.2 host pins the three shell columns with explicit grid-area
     (sidebar 1/1, center 1/2, right 1/3). Our drawer keeps the sidebar out of
     flow and leaves a single 1fr track, so the center column must not keep the
     host's hard-coded 1/2: that track is one of the two we force to 0, which
     collapses the whole conversation area to 0px wide (phone blank page).
     Re-seat it explicitly on the 1fr track. */
  [data-mobile-nav="frame"] > [class*="_centerCol"] {
    grid-area: 1 / 1 / 2 / 2 !important;
  }
  /* 0.2.2 also inserts a native drawer mask into the frame, and renders it as
     the FIRST child. We keep our own backdrop (z 1250) and own drawer column,
     so the host layer would only double-dim; worse, every drawer rule below
     anchors on '> :first-child' and would style the mask as the sidebar.
     Hide the host mask and keep the plugin's own. */
  [data-mobile-nav="frame"] > [class*="_drawerMask"] {
    display: none !important;
  }

  /* The sidebar column (first grid child) becomes a left drawer. The drawer
     hugs the sidebar content exactly (the wide sidebar carries an inline
     width, ~280px): a fixed 92vw box would leave a white strip where the
     container background shows beside the content.
     Closed state: translateX(-110%) — more than -100% of the max-content
     width — guarantees the whole drawer (and its shadow, had it one) leaves
     the viewport. A mere -100% leaves a sliver on screen; -105% (as used
     before) left 14px of the drawer plus a long 32px-blur shadow gradient
     visible along the left edge of the main UI. No box-shadow at all: the
     dimmed backdrop already separates drawer from content. */
  /* These legacy column rules stay armed on every host generation: the phone
     owner prefers this drawer over the official overlay one (2026-09-13). The
     host's own drawer ships NO full-screen backdrop, so the conversation beside
     it stays hit-testable - the rejection reason.
     Layering contract: this column is 1300 and the backdrop 1250 (base.css),
     both deliberately above the host's native sidebarCol at 1100. The earlier
     value of 40 sat BELOW that 1100: because this same rule also forces
     position/inset/width on the element, the column kept a correct-looking box
     while neither painting nor hit-testing, which is the "all black, click
     anywhere closes" root cause. The backdrop we append carries the dimming. */
  [data-mobile-nav="frame"] > [class*="_sidebarCol"] {
    position: absolute !important;
    inset: 0 auto 0 0 !important;
    /* !important is load-bearing: 0.2.2's AppFrame writes the drawer column's
       width as an INLINE style (style={{ width: sidebarWidth }} when drawer),
       which beats any plain declaration here. (The 0.1.x host rule
       [data-dsh-frame] [data-pane="sidebar"] that first made this important is
       gone from the 0.2.2 bundles.)
       280 is the drawer's hard floor, measured by sweeping the column width from
       304 down to 264: the inner surface is a FIXED 280px box and never
       reflows, so every pixel below 280 is simply clipped off its right edge
       (the list stays 270px at every width and its right edge sits at 278, so
       270 and below cut into the list itself). At exactly 280 the panel is fully
       intact - only the 12px of its right-hand padding is given up - which is
       what the owner asked for over the previous 304. Going narrower is a
       one-line change, but it starts eating content. */
    width: min(88vw, 280px) !important;
    /* 1300 is a contract with base.css: the host pins its native sidebarCol at
       z-index:1100 and paints its mid layers up to that band, so the drawer must
       sit above the host stack AND above our own backdrop at 1250 (which dims
       the content area). At 40 the backdrop covered the drawer itself, so
       opening it showed a full-screen dim with no drawer (measured 2026-09-13
       at 390px: backdrop [0,0,390,844] z1250 over column [0,0,320,844] z40, and
       elementFromPoint(40,300) returned the backdrop). Keep in sync with the
       backdrop z in base.css. */
    z-index: var(--dsh-z-drawer, 1300) !important;
    transform: translateX(-110%);
    transition: transform var(--dsh-ui-motion-dur-slow) var(--dsh-ui-motion-ease-glide);
    /* Keep the drawer's own content below the status bar / notch and above
       the bottom navigation bar / gesture bar: the drawer spans the full frame
       height (its absolute containing block is the frame's padding box, so the
       frame's own safe-area padding does NOT reach it). box-sizing: border-box
       keeps the drawer at exactly one viewport height while its background
       paints seamlessly behind both transparent system bars. */
    box-sizing: border-box !important;
    padding-top: var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) !important;
    padding-bottom: var(--dsha-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) !important;
    /* Kill the official sidebarCol right border: with the backdrop the edge
       reads cleanly, and the settings dialog (width:100% of this box) stays
       pixel-flush with the drawer. */
    border-right: none !important;

    /* The drawer's inner surface is 280px wide while the column is 88vw/320px, so
     the remaining 40px showed our own column background as a vertical strip
     along the right edge (measured: content right edge 280, column 320; the
     owner reported a white bar). The inner surface owns that band instead, so
     the strip is filled by the drawer's real surface colour.
     That scenario cannot recur as the layout stands: the column is
     min(88vw, 280px), never wider than the 280px inner surface, so the
     inequality that produced the band (column > surface) no longer holds at any
     viewport width (measured 430/390/340/320 = flush at 280, 300 -> 264,
     280 -> 246; a narrower column just crops the surface). The only change that
     would bring it back is raising the column's upper bound past 280px, or the
     host narrowing the inner surface below it. */
    /* The 40px band is a STACKING result, not a colour one: the drawer's inner
     surface is only 280px wide (host markup), while our column is 320px and
     carries z-index 1300 - so the column's own background paints OVER the
     surface's right 40px. Pixel-verified from a screenshot with the drawer open:
     x=10..270 rgb(249,250,251) (the surface) against x=285..315 rgb(255,255,255)
     (our white column). Repainting the column with the surface's own value makes
     the seam invisible.
     The value pinned here is the host's own drawer-fill token - the one
     .pI_x6G_sidebarCol paints with: --dsw-specific-sidebar-fill, i.e.
     --dsw-static-neutral-bluish-50 (#f9fafb) in light and
     --dsw-static-neutral-bluish-900 (#1b1b1c) in dark. Pinning it, rather than
     letting the host rule paint, keeps the band covered without depending on
     cascade order. The fallback is deliberately the token's LIGHT value: if the
     host ever renames this internal token the declaration degrades to today's
     light behaviour instead of going unset, so it cannot get worse. Do not
     "simplify" this back to --dsw-alias-bg-surface: that name is defined nowhere
     in the host, which froze this rule on its fallback and painted the drawer
     light in the dark theme (issue #192). */
    background: var(--dsw-specific-sidebar-fill, #f9fafb);
    /* Drawer swipe gestures (edge swipe-in / content swipe-out, see
     docs/specs/2026-08-27-sidebar-swipe-gestures.md).
     One rule is load-bearing for the gesture layer: dropping pan-x on the
     drawer lets horizontal pointermove events reach the gesture code —
     WITHOUT it the browser treats a horizontal stroke as a pan, fires
     pointercancel and the gesture never classifies (vertical panning stays
     intact). Start-hit lives in the gesture layer alone — no hotspot element
     (removed per audit C2, 2026-08-27) and, since issue #268, no geometric
     start zone either: the closed state may start a stroke anywhere and the
     DIRECTION picks the family. pinch-zoom rides along with the
     root value so a browser-applied zoom stays undoable inside the drawer
     too (#45); touch-action intersects down the ancestor chain, so a bare
     pan-y here would cancel the root's pinch permission. */
    touch-action: pan-y pinch-zoom !important;
  }

  /* 壁纸兼容（issue #228）：deepseek-harness-background 0.6.x 在
     body[data-dsh-bg] 上把 --dsw-specific-sidebar-fill 置为 transparent（body 内联），
     而抽屉列以该令牌为唯一底色；令牌存在时 var() 的 fallback 不会生效，整列
     于是透出壁纸。宿主内表面（sidebarCol）用同一令牌，也透明，没有第二层
     填充源。壁纸启用时按该令牌自身的两档静态值补回原色：浅色
     --dsw-static-neutral-bluish-50、深色 --dsw-static-neutral-bluish-900。
     这两个静态令牌在明暗两套里取值相同，所以深色必须单独一条。
     规则只在 body[data-dsh-bg] 下命中，无壁纸时完全不参与。 */
  /* @patch
     id: wallpaper-drawer-fill
     for: deepseek-harness-background 0.6.x 的 body[data-dsh-bg]（壁纸启用时把 --dsw-specific-sidebar-fill 置为 transparent）
     why: 抽屉列的唯一底色就是该令牌，第三方插件把它清空后整列透出壁纸；宿主内表面同样透明，没有其它填充源
     until: 上游提供不透明的面板填充接缝，或不再把 --dsw-specific-sidebar-fill 置空——届时本块删除
     test: tests/wallpaper-surface-fill.test.ts
  */
  body[data-dsh-bg] [data-mobile-nav="frame"] > [class*="_sidebarCol"] {
    background: var(--dsw-static-neutral-bluish-50, #f9fafb);
  }
  body[data-ds-dark-theme][data-dsh-bg] [data-mobile-nav="frame"] > [class*="_sidebarCol"] {
    background: var(--dsw-static-neutral-bluish-900, #1b1b1c);
  }

  /* Closed slot, at the host's OWN specificity. 0.1.5 added a narrow-branch
     rule [data-dsh-frame][data-sidebar-collapsed] [data-pane="sidebar"]
     { width:52px !important; transform:none; pointer-events:none;
     background:transparent !important } - specificity (0,3,0), one class above
     the rule above, so it won BOTH width and transform: the closed drawer
     stayed a 52px transparent shell at x=0 and the only state delta left was
     the width (52<->280), which "transition: transform" cannot animate.
     Measured 2026-09-17: closed pane transform:none / width:52 /
     rect [0,0,52,844], and every frame sampled across a toggle click stayed
     transform:none - the owner's "no slide animation on click" report.
     Matching that specificity (plus !important, since the host declaration is
     important) restores the design's own slot (spec 2026-08-27, drawer DOM):
     a min(88vw, 280px) column translated -110% of its own width, i.e. -308px
     at 390px. The gesture layer never depended on this rule - it writes an
     inline transform !important - so only the CSS-driven click paths regressed. */
  [data-mobile-nav="frame"][data-sidebar-collapsed] > [class*="_sidebarCol"] {
    /* Width must stay IDENTICAL to the open state (var(--mobile-drawer-width),
       i.e. 80vw on phones). This block used to pin the closed column to
       min(88vw, 280px), which is 280px at a 390px viewport while the open state
       is 312px — so the close commit slid the column out to translateX(-100%)
       of 312 (= -312px), then the host commit dropped the inline transform and
       the stylesheet's 280px width re-resolved the same percentage to -280px.
       That 32px second step is the owner's 「收回会有一刻停在这里之后才能完全
      收回」/「停的位置正好是我手最后放开的地方」report. Width no longer changes
       with the open state, so the slot is one fixed number in both states and
       only transform animates.
       -110% keeps the bleed margin the 768–1023 tablet branch has no
       visibility:hidden to cover. */
    width: var(--mobile-drawer-width, min(88vw, 280px)) !important;
    transform: translateX(-110%) !important;
    will-change: transform;
  }

  /* Expanded state (frame without data-sidebar-collapsed) slides the drawer in.
     The open state must be transform:none — NOT translateX(0): an identity
     transform still makes the drawer the containing block for fixed-position
     descendants (the settings dialog's .VOzbGW_overlay is portaled into the
     sidebar DOM). With the identity transform the wide settings sheet
     (100vw-16) overflows the 280px drawer, the dialog's focus scrolls the
     overflow:hidden drawer to scrollLeft=102, and every static child (plus the
     fixed overlay) shifts 102px off-screen. With transform:none the overlay is
     viewport-anchored: it dims the full screen and the sheet sits at left:8. */
  [data-mobile-nav="frame"]:not([data-sidebar-collapsed]) > [class*="_sidebarCol"] {
    transform: none !important;
  }


  /* The host's own drawer handle. It renders the branded fish glyph (a 24x17
     path in a 23.16x17.04 viewBox) and the phone owner reads it as a stray
     "whale" sitting at the very top-left of the header: measured [10,14,44,44]
     against our own toggle at [8,12,28,28], i.e. the two overlap in the same
     corner. It also duplicates what our toggle already does, so on the mobile
     branch it is removed. The selector keys on the host's own label - the
     element carries no distinguishing class (hHd-Xa_iconButton is shared with
     every other icon button, and the label flips to "Collapse sidebar" when the
     drawer is open, which is why the attribute prefix matches both states and
     both get removed). Nothing in this plugin queries that element; the drawer
     still opens from our toggle, the edge swipe, and closes by tapping the
     backdrop or swiping it away. */
  /* 2026-11-05：0.1.x 的 [data-pane="sidebar"] / [data-dsh-responsive-part="sidebar-toggle"]
     两臂已删——0.2.2 宿主包里这两个属性零输出（当年与 @linxin666/dsh-web-all 的 (0,4,0) 平局也
     随之消失）。留下的哈希类与按标签的兜底都带前导 html，与第三方注入的同类规则不再按表序分胜负。 */
  html [data-mobile-nav="frame"] [class*="hHd-Xa_toggle"]:is([aria-label*="sidebar" i], [aria-label*="侧边栏"]),
  /* The label-only fallbacks MUST stay scoped to the seats the host's own
     drawer handle can live in. Unscoped they match by aria-label substring,
     and the session row's ⋯ carries 会话“<title>”的操作 — so any session
     whose title contains 侧边栏 (or "sidebar") lost its ⋯ menu entirely
     (2026-09-22 phone repro: title 侧边栏不见了 → rowActions button
     display:none, row height unchanged, time shifted right by the 16px the
     button would have taken). Anchor them to the frame's leading seat and to
     the header's leading cell instead. */
  html [data-mobile-nav="frame"] [data-conversation-header-leading] button[aria-label*="sidebar" i],
  html [data-mobile-nav="frame"] [data-conversation-header-leading] button[aria-label*="侧边栏"],
  html [data-mobile-nav="frame"] [data-shell-leading] button[aria-label*="sidebar" i],
  html [data-mobile-nav="frame"] [data-shell-leading] button[aria-label*="侧边栏"] {
    display: none !important;
  }

  /* The host's own right sidebar IS the Files panel on phones, and the host
     pins it as a full-bleed sheet: [data-sidebar-right-panel=fullscreen]
     carries inset:0 (0.1.5: position:fixed; 0.2.x dockkit: position:absolute,
     both spanning the whole viewport) and no inset of its own (the host CSS
     never mentions safe-area at all). Its top row - the tab strip holding the
     tab label, the + button and the Split / Exit-fullscreen pair at the right
     edge - therefore sat UNDER the status bar: measured at 390x844 with the
     panel open, the strip is [0,0,390,38] and the phone's status bar owns the
     top of the screen. The frame's own safe-area padding cannot reach it: the
     panel starts at the viewport top regardless of the frame's padding box.
     Taking the inset as padding pushes the whole row below the status bar,
     with the right-hand buttons still on the right edge.
     ONLY the fullscreen form: the host's docked form (measured at 820x1180 -
     form=push, position:absolute, 365px right-anchored) has the frame's
     padding box as its containing block, so it already starts below the
     status bar; padding it too would add the inset a second time. A host
     generation that renames the form value should fail the probe loudly
     instead of silently double-padding. The rule lives in the mobile branch,
     so desktop keeps the host layout. */
  [data-sidebar-right-panel="fullscreen"] {
    box-sizing: border-box !important;
    padding-top: var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) !important;
    padding-bottom: var(--dsha-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) !important;
  }

  /* 0.2.0 dockkit 重构删掉了面板本体自带的 z-index 与底色（0.1.5 是
     .P3OORG_panel{z-index:10; background:var(--dsw-alias-bg-base)}）。下面两条
     规则各补回一条，共用 [data-sidebar-right-open] 门控：fullscreen 形态值由
     视口宽度推导、关态也在场，且关态面板的 rect 同样铺满视口（实测 390x844 →
     [0,0,390,844]），漏门会给关闭态那块空面板涂色/抬层。 */
  /* @patch
     id: fullscreen-panel-sheet
     for: dsh-client-ui-sidebar-right 0.2.x 的 [data-sidebar-right-panel="fullscreen"]（0.2.0 起面板本体不再自带 z-index）
     why: 面板 z auto 而活跃会话的输入卡座是 sticky z-index:7，面板自身表面被输入卡压住；恢复 0.1.5 的 z-index:10，面板重新是一整张 sheet
     until: 上游把 z-index 还给面板本体，或给全屏面板一个不依赖 z 的层叠接缝——届时本块删除
     test: tests/fullscreen-panel-sheet.test.ts
  */
  [data-sidebar-right-open][data-sidebar-right-panel="fullscreen"] {
    /* 40：高过会话顶栏（30）与输入区，与 DSH 0.1.7 dock 层一致，低于抽屉与弹层。 */
    z-index: 40 !important;
  }
  /* @patch
     id: wallpaper-panel-fill
     for: deepseek-harness-background 0.6.x 的 body[data-dsh-bg]（壁纸启用时把 --dsw-alias-bg-base 置为 transparent）+ 0.2.x 全屏右侧栏面板
     why: 面板唯一的底色就是继承来的 --dsw-alias-bg-base（浅色 = neutral-bluish-00、深色 = neutral-bluish-950）；令牌被清空后全屏面板整片透出会话正文，无壁纸时内容层自绘该令牌故不需要常驻补色
     until: 上游给全屏面板提供不透明的填充接缝，或不再把 --dsw-alias-bg-base 置空——届时本块删除
     test: tests/wallpaper-surface-fill.test.ts
  */
  body[data-dsh-bg] [data-sidebar-right-open][data-sidebar-right-panel="fullscreen"] {
    background-color: var(--dsw-static-neutral-bluish-00, #fff);
  }
  body[data-ds-dark-theme][data-dsh-bg] [data-sidebar-right-open][data-sidebar-right-panel="fullscreen"] {
    background-color: var(--dsw-static-neutral-bluish-950, #151517);
  }

  /* Phone chrome keeps only the collapse control. Split visibility must not
     depend on data-dockkit-split-blocked: DockLayout measures after each commit,
     so conditional display can alternate blocked/allowed at the width threshold.
     Hide the wrapper too, since a blocked split wrapper is a tab stop. */
  @media (max-width: 767px) and (pointer: coarse) {
    [data-sidebar-right-panel] [data-dockkit-split-button],
    [data-sidebar-right-panel] span:has(> [data-dockkit-split-button]),
    [data-sidebar-right-panel] [data-sidebar-right-mode="push"] {
      display: none !important;
    }
  }

  /* Keep the query and width in sync with platform/breakpoints.ts. */
  @media (width < 768px) and (pointer: coarse) {
    [data-mobile-nav="frame"] {
      --mobile-drawer-width: 80vw;
      --mobile-drawer-duration: .28s;
      --mobile-drawer-side: 1;
      --mobile-drawer-motion: var(--mobile-drawer-duration) var(--dsh-ui-motion-ease-glide);
      /* Visual hierarchy (spec 2026-11-28 visual-hierarchy-design): the black
         scrim that used to press the whole main session dark is replaced by a
         light veil so the session reads as faded, not blacked out. The veil
         rides the existing frame ::after (base.css.ts) — restyling that mask's
         own background is the ONLY lever allowed here: giving the conversation
         subtree, or any of its ancestors, an opacity is what repainted the whole
         tree and produced the dropped frames the spec forbids revisiting. */
      --mobile-drawer-veil: rgba(255, 255, 255, .62);
      --mobile-drawer-cast: rgba(15, 23, 42, .26);
      overflow: clip;
    }
    /* Dark theme: a white veil over a dark conversation reads as glare, not
       depth, so the veil flips to a dark translucent one of the same job. */
    body[data-ds-dark-theme] [data-mobile-nav="frame"] {
      --mobile-drawer-veil: rgba(12, 12, 14, .58);
      --mobile-drawer-cast: rgba(0, 0, 0, .5);
    }
    /* Only the moving surfaces and veil change with the open state. Keeping
       their poses out of inherited frame variables leaves the conversation
       descendants outside that part of the style update. The veil follows
       the committed left drawer, and fades before the late close commit.
       The closing arm keeps the veil background for the whole fade: the close
       pre-fade clears the dim marker BEFORE the slide lands, so without it the
       ::after falls back to the black scrim in base.css.ts and the still-opaque
       mask hard-cuts white -> black on the first frame of every phone close
       (background is not transitionable). opacity stays 0 on both arms — the
       closing state never wants a raised mask. */
    html [data-mobile-nav="frame"][data-mobile-nav-dim="1"]::after,
    html [data-mobile-nav="frame"][data-mobile-drawer-closing]::after {
      background: var(--mobile-drawer-veil);
      opacity: 0;
    }
    html [data-mobile-nav="frame"][data-mobile-nav-dim="1"]:where(:not([data-sidebar-collapsed], [data-mobile-drawer-closing]))::after {
      opacity: 1;
    }
    [data-mobile-nav="frame"]:dir(rtl) { --mobile-drawer-side: -1; }

    /* Keep the conversation's layout width while moving its column.
       ONLY transform is transitioned: transform is compositor-only, while an
       animated border-radius cannot be composited — it repaints the whole card
       on every frame, and this card carries the entire conversation subtree
       (2101 nodes measured at 390px). The radius still switches with the state;
       it just snaps at the state change instead of morphing across the .28s
       slide, which costs one repaint instead of ~17. */
    [data-mobile-nav="frame"] > [class*="_centerCol"] {
      transition: transform var(--mobile-drawer-motion);
    }
    [data-mobile-nav="frame"][data-mobile-drawer-drag] > [class*="_centerCol"],
    [data-mobile-nav="frame"][data-mobile-drawer-closing] > [class*="_centerCol"] {
      /* translation only — see the note on the open state below: an animated
         scale re-rasterizes the whole conversation subtree every frame. */
      transform: translateX(0px);
      border-radius: 0;
    }
    [data-mobile-nav="frame"]:not([data-sidebar-collapsed], [data-mobile-drawer-closing]) > [class*="_centerCol"] {
      /* scaleY(.96) removed 2026-12: a changing scale forces the compositor to
         re-rasterize the whole conversation subtree every frame of the slide
         (2101 nodes at 390px), which is what made the text look soft while the
         drawer moved. Translation alone stays on the compositor. */
      transform: translateX(calc(var(--mobile-drawer-side) * var(--mobile-drawer-width)));
      border-radius: 20px;
    }

    [data-mobile-nav="frame"] > [class*="_sidebarCol"] {
      width: var(--mobile-drawer-width) !important;
      inset: 0 auto 0 0 !important;
      inset-inline: 0 auto !important;
      border-radius: 0 !important;
      box-shadow: calc(var(--mobile-drawer-side) * 10px) 0 30px var(--mobile-drawer-cast);
      /* Same reason as the centre column above: radius snaps at the state
         change instead of morphing across the slide. */
      transition: transform var(--mobile-drawer-motion) !important;
    }
    [data-mobile-nav="frame"]:where(:not([data-mobile-drawer-closing]):is(:not([data-sidebar-collapsed]), [data-mobile-nav-right-open])) > [class*="_sidebarCol"] {
      border-radius: 20px !important;
    }
    [data-mobile-nav="frame"] > [class*="_sidebarCol"] > [data-shortcut-modal="sidebar"] {
      width: 100% !important;
      /* The inner surface paints its own fill over the column, so the card's
         radius has to be repeated here or the square surface corners show
         through the rounded column. Deliberately NO overflow clipping on either
         element: the settings sheet is portaled INTO this subtree as a fixed
         overlay, and clipping it here is the documented 102px drift regression. */
      border-radius: inherit;
    }
    [data-mobile-nav="frame"][data-sidebar-collapsed] > [class*="_sidebarCol"] {
      transform: translateX(calc(-100% * var(--mobile-drawer-side))) !important;
      /* The closed column pins its right edge to x=0 (translateX(-100%) of its
         own width), so the open-state shadow — 10px offset plus a 30px blur,
         thrown toward the session — spills ~40px of visible smudge onto the
         screen's left edge. It used to stay there until the host commit put
         visibility:hidden on the column, which is the owner's 「阴影退回的时候
         还会有一刻留在那里之后才会消失」 report. At rest the drawer is fully
         off-screen, so there is nothing to cast onto: drop the shadow in the
         closed state instead of letting it fade.
         The drag branch below only writes transform, so a drag that starts from
         closed has no shadow until the column reaches the open slot — which is
         correct: while the finger drags the column in, the shadow would be the
         only thing crossing the screen edge before the column itself does. */
      box-shadow: none !important;
    }
    [data-mobile-nav="frame"][data-mobile-drawer-drag]:not([data-sidebar-collapsed]) > [class*="_sidebarCol"] {
      transform: translateX(0%) !important;
    }

    /* DSH Tavern: 右侧全屏面板自带「‹ 回到故事」返回胶囊与右滑退出，保持全宽铺满、不挤压中心列、不挂 hit 遮罩。 */
    [data-mobile-nav="frame"] [data-sidebar-right-panel="fullscreen"] {
      width: 100% !important;
      inset-inline: 0 !important;
      background-color: transparent !important;
      --dsh-dockkit-dock-layer: 40;
    }
    [data-mobile-nav="frame"] [data-sidebar-right-panel="fullscreen"] :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]) {
      transform: translateX(calc(100% * var(--mobile-drawer-side))) !important;
      transition: transform var(--mobile-drawer-motion), visibility 0s linear var(--mobile-drawer-duration) !important;
    }
    [data-mobile-nav="frame"]:is([data-sidebar-collapsed], [data-mobile-drawer-drag]) [data-sidebar-right-panel="fullscreen"] :is([data-dockkit-host="dock"], [data-dockkit-empty]) {
      background-color: var(--mobile-drawer-surface, var(--dsw-alias-bg-base, #fff));
    }
    body[data-dsh-bg] [data-mobile-nav="frame"] { --mobile-drawer-surface: var(--dsw-static-neutral-bluish-00, #fff); }
    body[data-ds-dark-theme][data-dsh-bg] [data-mobile-nav="frame"] { --mobile-drawer-surface: var(--dsw-static-neutral-bluish-950, #151517); }
    [data-mobile-nav="frame"]:where([data-sidebar-collapsed]:not([data-mobile-drawer-closing])) [data-sidebar-right-panel="fullscreen"]:where([data-sidebar-right-open]:not([hidden], [hidden] *)) :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]) {
      transform: translateX(0px) !important;
    }
    [data-mobile-nav="frame"][data-mobile-drawer-drag][data-sidebar-collapsed] [data-sidebar-right-panel="fullscreen"] :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]),
    [data-mobile-nav="frame"][data-sidebar-collapsed] [data-sidebar-right-panel="fullscreen"][data-sidebar-right-open] :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]) {
      visibility: visible !important;
      transition: transform var(--mobile-drawer-motion) !important;
    }
    [data-mobile-nav="frame"] [data-sidebar-right-panel="fullscreen"] :is([data-dockkit-host="dock"], [data-dockkit-empty]) {
      touch-action: pan-y pinch-zoom;
    }

    /* Keep the guide groups independently composited. Android WebView can
       otherwise reuse tiles from the conversation as the hidden dock appears. */
    html[data-dsh-native-webview] [data-sidebar-right-panel="fullscreen"]:is([data-dsh-native-right="show"], [data-sidebar-right-open])
      .dsh-tavern-start > section {
      transform: translateZ(0);
    }
    /* Android slides the WebView itself. Keep the dock in one fixed pose
       throughout the stroke without invalidating the conversation tree. */
    html body [data-mobile-nav="frame"] [data-sidebar-right-panel="fullscreen"][data-dsh-native-right="show"] {
      z-index: 40;
      background: var(--fk-s-base-bgSolid, Canvas) !important;
    }
    html body [data-mobile-nav="frame"][data-sidebar-collapsed] [data-sidebar-right-panel="fullscreen"][data-dsh-native-right="show"]
      :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]) {
      transform: translateX(0px) !important;
      transition: none !important;
      visibility: visible !important;
    }
    html body [data-mobile-nav="frame"][data-sidebar-collapsed] [data-sidebar-right-panel="fullscreen"]:is([data-dsh-native-right="hide"], [data-dsh-native-right="warm"])
      :is([data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]) {
      transition: none !important;
      transform: translateX(100%) !important;
    }
    html body [data-mobile-nav="frame"] [data-sidebar-right-panel="fullscreen"]:is([data-dsh-native-right="hide"], [data-dsh-native-right="warm"]) {
      opacity: 0 !important;
    }

    @media (prefers-reduced-motion: reduce) {
      [data-mobile-nav="frame"] { --mobile-drawer-duration: 0s; }
    }
    :root[data-dsh-motion="reduced"] [data-mobile-nav="frame"] { --mobile-drawer-duration: 0s; }

  }

  /* prefers-reduced-motion: the drawer's .28s slide is motion; drop it
     (audit S2 2026-08-27 — the old reduce block only covered the settings
     sheet and its mask). Same idiom as the animation:none blocks below. */
  @media (prefers-reduced-motion: reduce) {
    [data-mobile-nav="frame"] > [class*="_sidebarCol"] {
      transition: none !important;
    }
  }
  :root[data-dsh-motion="reduced"] [data-mobile-nav="frame"] > [class*="_sidebarCol"] {
      transition: none;
    }


  /* Drag handles are useless on touch and would float over the drawer. */
  [data-side="sidebar"],
  [data-side="details"] {
    display: none !important;
  }

  /* --- Conversation text on mobile ---
     The official message flow keeps desktop's 32px side gutters and 16px
     type. On a phone: shrink the type a notch and widen the lines by
     trimming the gutters (the sidebar drawer list keeps its size). The
     flow's scroll container holds the markdown <p> paragraphs; since
     DSH 0.1.2-rc.1 the composer is a Lexical contenteditable that also
     renders real <p> paragraphs inside its own _scroll container, so the
     composer must be excluded explicitly via
     :not(:has([data-composer-input])). */
  /* The official main scroll body reserves scrollbar-gutter for desktop
     scrollbars (8px), which shoves every column off-center on a phone.
     Classic desktop scrollbars (Edge/Chrome) also occupy ~8-17px in a
     phone-sized viewport, shifting the column further. Mobile scrolling
     is touch/wheel, so remove the scrollbar entirely on phones: the
     column is then exactly centered in every browser. */
  [data-phase] [class*="_scrollBody"] {
    scrollbar-gutter: auto !important;
    scrollbar-width: none;
  }
  [data-phase] [class*="_scrollBody"]::-webkit-scrollbar {
    display: none !important;
    width: 0;
    height: 0;
  }
  /* ---------- selection-drag autoscroll ramp (2026-10-07 live-host probe) ----------
     Report (Android): once the conversation chrome became unselectable, dragging
     the selection handle up stopped grabbing the title bar, but the conversation
     did not scroll WITH the finger - it teleported a few screens up instead.
     Mechanism measured on the live host (390x844, touch-emulated, selection anchor
     inside the message flow, pointer held 1.4s): Blink only starts autoscrolling a
     selection drag once the pointer is within ~3px of the scrollport's top edge,
     and the RATE grows with how far the pointer sits ABOVE that edge, saturating
     fast - y=140/100 -> 0 px/s, y=70 -> 1018, y=50 -> 2225, y=30 -> 3329,
     y=10 -> 3232 px/s. The conversation scrollport's top edge is the header's
     bottom edge (y=67), so every finger position on the header is 17-57px "above
     the list" and lands in the 2200-3300 px/s band: one 777px screen every ~0.23s,
     which reads as dropped frames / a jump to somewhere else. The ramp is
     geometric, not ours - from y>=100 nothing scrolls at all, so the speed is
     decided by where the list's box starts.
     Fix: extend the scrollport's box up under the header so a drag point over the
     header is only a few px above the list edge. Measured with the box moved to
     y=0: y=30 -> 0 px/s, y=10 -> 595 px/s. The visual position is unchanged by
     construction - the box grows upward by H while padding-top: H pushes the
     content back down, so an element at content offset X still paints at
     H + X - scrollTop (live-host check: header [0,0,390,67] and the composer seat
     [0,740,388,104] are identical before/after; only the box [0,67,388,777] ->
     [0,0,388,844] and scrollHeight +H move).
     H comes from --mobile-nav-header-h, written by the reconciler task
     "header-metrics" (phone-chrome.ts) as the header's bottom edge measured from
     the frame's top. It is 0px whenever the header is not measurable (hero / blank
     header), which makes both declarations below a no-op - the layout fails open if
     the host ever stops rendering a conversation header. Phone tier only: the
     desktop header is an ordinary in-flow bar and there is no touch selection drag
     to ramp. */
  [data-mobile-nav="frame"] [data-phase] [class*="_scrollBody"] {
    margin-top: calc(-1 * var(--mobile-nav-header-h, 0px)) !important;
    padding-top: var(--mobile-nav-header-h, 0px) !important;
  }
  /* 壁纸可见时（dsh-dream-skin 挂 body[data-dsh-wallpaper-active]），移动端顶栏透明融入壁纸；
     取消 _scrollBody 的负 margin-top 上钻，使滚动正文在顶栏下沿被自然裁切，避免滚过透明顶栏背后透字。 */
  html:not(:has(style[data-plugin-css="dsh-dream-skin/interface-skin"])) body[data-dsh-wallpaper-active] [data-mobile-nav="frame"] [data-phase] [class*="_scrollBody"] {
    margin-top: 0 !important;
    padding-top: 0 !important;
  }
  /* DSH 0.3.x 在会话根容器（_root）内放了桌面列宽拖拽手柄（_widthHandle，left≈559px），
     会把 _root 的 scrollWidth 撑到 565px；而 _root 使用 overflow:hidden 允许浏览器在焦点/弹层
     触发时编程式改写 scrollLeft，导致整个顶栏、正文与输入栏向左偏出半屏且无法滚回。
     移动端隐藏桌面拖拽手柄，并把 _root 横向裁切改为 clip，彻底杜绝整屏横向跑偏。 */
  [data-mobile-nav="frame"] [class*="_widthHandle"] {
    display: none !important;
  }
  [data-mobile-nav="frame"] [class*="_centerCol"] [class*="_root"]:has([data-conversation-scroll]) {
    overflow: clip !important;
  }
  /* ---------- selection handle drag: keep the extent local (2026-10-07) ----------
     The phone selection handle drag is a native (Android WebView
     TouchSelectionController) gesture: each move hit-tests the handle position to
     resolve the selection extent and then reveals that extent. With the bar
     unselectable but still hit-testable it won that hit test, Blink walked FORWARD
     in DOM order to the next selectable node - the flow's first item, the
     "Load earlier" gate, measured on the live host - and revealed it: the viewport
     teleported to the top of the conversation instead of extending by a line
     (reported as "not scroll-selection, it jumps somewhere else"). Dropping the bar
     out of the hit test for the duration of the selection lets the same point
     resolve into the message the lifted box above now puts underneath it, so the
     extent stays local and the scroll ramp stays gentle. 「pointer-events」 only -
     no layout change, so nothing reflows while the finger is down. The marker is
     set by installSelectionChromeYield (phone-chrome.ts) and only for selections
     that live in the conversation (composer/drawer keep their chrome
     interactive); header buttons remain reachable the moment the selection
     collapses, which is also what a tap anywhere else does. */
  html[data-mobile-nav-selecting] [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) {
    pointer-events: none !important;
  }
  /* A transparent header was harmless while nothing could scroll underneath it;
     with the box lifted it would show the messages through the title row
     (headless screenshot 2026-10-07: message text bled across "Standard mode"
     and the tab strip), so the header rule below now carries an opaque
     background. */
  /* Message action rows (copy / run-time badges) can overflow the right
     edge on narrow screens — keep them inside the message width. */
  [data-phase] [class*="_actions"] {
    overflow: hidden;
  }
  [data-phase] [class*="_actions"] [class*="_timeEnd"] {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap !important;
  }

  /* Message tooltips are redundant on touch: the icon already flips to a
     checkmark. role="tooltip" stays globally suppressed: genuine ARIA
     tooltips are exactly what the sticky-residue fix targets. The old
     actions-row "_bubble" arm (DSH 0.1.2 inline tooltip shape) was removed
     with the low-generation branches. Never widen this to
     [data-message-bubble]: that is the user message itself (2026-09-06
     regression hid every user message on touch devices). */
  /* （2026-11-06 审计 D7）这里原本还套了一层 @media (hover:none),(pointer:coarse)，
     外层已经是 pointer:coarse，内层恒真，包裹去掉。 */
  [data-phase] [role="tooltip"] {
    display: none !important;
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
  }

  [data-phase]
    [class*="_scroll"]:not([class*="_scrollBody"]):not(:has([data-composer-input])):has(p) {
    padding-left: 20px;
    padding-right: 20px;
    /* Message text follows the host's own font-size axis (Settings -> 字号大小)
       instead of a frozen phone constant. The host writes the user's choice to
       <body> as --dsh-content-font-size and derives the longhand token
       --dsw-font-markdown-base-font-size from it; the previous 15px !important
       cut that chain at the container, so settings 12-17 did nothing for message
       text while the host's own markdown blocks still moved — two sizes mixed in
       one column (#52). Read the longhand token only: the other token ending in
       -base is the font shorthand, an invalid font-size value that the parser
       drops and the cascade silently falls back on. The fallback chain ends at
       the host's own default axis value. */
    font-size: var(--dsw-font-markdown-base-font-size, var(--dsh-content-font-size, 14px)) !important;
  }
  /* Descendants only inherit: the host already resolves the same token on its
     own markdown blocks (and its styles pin 16px on paragraphs / list items),
     so a rule per p / li / user-message text would cut the axis a second time. */
  [data-phase]
    [class*="_scroll"]:not([class*="_scrollBody"]):not(:has([data-composer-input])):has(p) p,
  [data-phase]
    [class*="_scroll"]:not([class*="_scrollBody"]):not(:has([data-composer-input])):has(p) li,
  [data-phase]
    [class*="_scroll"]:not([class*="_scrollBody"]):not(:has([data-composer-input])):has(p) [
      class*="_text_"
    ] {
    font-size: inherit !important;
  }

  /* Markdown tables: the official table uses width:max-content, so on a phone
     it hugs the content and leaves dead space beside/inside the table. Force
     the table to fill the message column and let the table wrapper handle
     overflow if a cell is genuinely too wide. */
  [data-phase] table {
    width: 100%;
    max-width: 100%;
  }
  [data-phase] th,
  [data-phase] td {
    max-width: none;
    min-width: 0;
  }

  /* Markdown images: the official rule often forces width:100%, which
     upscales small square images to the full message column. Show small
     images at their intrinsic size; large / very wide images still scale
     down to fit the column (max-width:100% keeps horizontal panoramas
     adaptive without overflowing). */
  [data-phase] [class*="_scroll"]:not([class*="_scrollBody"]) img {
    width: auto !important;
    max-width: 100% !important;
    height: auto !important;
    /* Cap square / tall images so a big sticker does not dominate the
       narrow column; landscape images stay governed by max-width only.
       The plain px line is the fallback for engines without dvh. */
    max-height: 220px !important;
    max-height: min(40dvh, 220px) !important;
  }

  /* User bubbles: the official stack is capped at min(525px, 82%), which on a
     phone leaves a large blank strip on the left and pushes the bubble high.
     On mobile let the user message fill the same full width as assistant
     messages (the bubble background then spans the whole message column). */
  [data-phase] [class*="_userStack"],
  [data-phase] [class*="_userStack"] [data-message-bubble] {
    box-sizing: border-box;
    width: fit-content;
    max-width: 100%;
  }

  /* --- Hero 工作区行上的「工作树」块（2026-11-07，店主拍板方案 E）---
     默认布局：heroWorkspaceRow 是一条 nowrap 的 flex 行（宿主 padding 0 16 0 20、
     gap 2px、align-items:center），里面依次是工作区 chip、directoryFlow / 预设两个
     槽、以及 margin-left:auto 的 heroOptions。forge 插件（开源版 0.2.2-rc.1 的
     WorktreeToggle）把自己的「分支」按钮 + 「新建工作树」复选挂进 heroOptions，并在
     自己的 @media (width<=600px) 里把根盒改成 flex-direction:column —— 两行 28px
     叠成 56px 高。390px 真机实测：heroOptions 126.1×56，把同一行的模式 chip 压到
     67.3px（「标准模式」只剩两个字宽），右侧同时留下一条竖直空白。
     店主否决了「只加高不换行」（A）与「砍文字」（其它分支），要的是**工作树块自己
     占一行、且分支与新建工作树横向排开**。三条规则配套：
       ① 行允许换行并给 4px 行距；
       ② heroOptions 撑满整行（basis 100% 必折行）+ order:-1 排到工作区 chip 之上
          + 右对齐（保留宿主本来 margin-left:auto 的观感）；
       ③ 工作树根盒改回横排，间距 8px（比宿主 2px 松，两颗控件各自有 28px 高度，
          贴太近容易误触）。
     实测（390×844，触摸仿真）：行高 56→60（多出的一行被工作树块自己 56→28 抵掉），
     工作树块 126.1×56→202.6×28，模式 chip 67.3→143.5px，doc scrollWidth 恒 390、
     无横向溢出，composer 卡顶 425.4→427.4（+2px，挤进 hero 相位本来就富余的留白）。
     全部规则用 :has([data-forge-worktree]) 门控：没装 forge 的 profile 上 hero 行
     一个像素都不变，也不给空 heroOptions 留出空行。 */
  /* @patch
     id: hero-forge-worktree-row
     for: @deepseek-ai/dsh-experimental-client-ui-forge 的 WorktreeToggle（heroOptions 槽内的 [data-forge-worktree]）
     why: 插件自带的 @media (width<=600px) 把根盒改成纵向两行 56px，同一条 nowrap 的 hero 行里把模式 chip 压窄并留下竖直空白
     until: forge 自己给出窄屏横排形态，或宿主把 heroOptions 挪出 heroWorkspaceRow，届时删本块
     test: tests/css-rules.test.ts
  */
  @media (max-width: 767px) and (pointer: coarse) {
    /* 只在手机档折行。平板（768–1023）原本就放得下：实测 768 时行宽 744、
       工作区 chip 152.6 + 预设 chip ≈120 + 工作树块 202.6 加起来远小于可用宽，
       forge 自己的媒体查询（视口 600px 起效）在那一档也还没把根盒改成竖直，
       所以那里一个像素都不该动。（2026-11-07 首版写在顶层移动块里，768 上
       实测多折出一行 60px 高——属于加料，收窄到此档。） */
    [class*="heroWorkspaceRow"]:has([data-forge-worktree]) {
      flex-wrap: wrap !important;
      row-gap: 4px !important;
    }
    [class*="heroWorkspaceRow"]:has([data-forge-worktree]) > [class*="heroOptions"] {
      flex: 0 0 100% !important;
      order: -1 !important;
      justify-content: flex-end !important;
      margin-left: 0 !important;
    }
    [class*="heroWorkspaceRow"]:has([data-forge-worktree]) [data-forge-worktree] {
      flex-direction: row !important;
      align-items: center !important;
      gap: 8px !important;
    }
  }

  /* --- Composer bottom row on mobile ---
     The official row contains two lanes: tools (plus + permission/mode
     controls) and trailing (model + context + send). The previous rules made
     the modes lane flex:none, so its full intrinsic width collided with the
     model selector on narrow phones. Keep fixed hit targets fixed, but let
     text-bearing controls shrink and ellipsize before they paint over the
     trailing lane. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) {
    box-sizing: border-box;
    container-type: inline-size;
    container-name: dsh-mobile-composer;
    flex-wrap: nowrap;
    /* 2026-09-23 店主："每个功能键隔的空间太多"。真机实测间距主要不是 gap（6px）
       而是各控件自己的内边距；这里 gap 收到 3px，配合下面模型 chip 的 padding
       收紧，把右簇焊成一团。 */
    gap: 3px;
    padding-left: 6px;
    padding-right: 6px;
    /* The dropdown menu is absolutely positioned inside this row; any
       overflow: hidden here would clip it. Inner lanes keep their own
       overflow clipping, so the row itself can stay visible. */
    overflow: visible;
  }
  /* Dual-primary form (subagent view: stop + send). The four-control
     cluster [model][meter][stop][send] overflows the single-row lane the
     nowrap rule above enforces; the model pill is the only shrinkable
     item, so it collapses to zero and the fixed trio loses its auto
     margin (all hug the lane's left edge, send may even paint off-view).
     Restore the official wrap for this form only: the trailing lane
     drops to a second full-width row where the four controls always
     fit. Main-session three-control form keeps single-row layout. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]):has([class*="_primary"] ~ [class*="_primary"]) {
    flex-wrap: wrap;
  }
  /* Issue #140: in that same dual-primary form the stop key and the send key
     sit one 3px lane-gap apart — two same-shaped 34px pills where a mis-touch
     on the left one interrupts the running reply. The 2026-09-23 「焊在一起」
     3px decision keeps governing the main session's [model][send] cluster;
     only this form (the one with two adjacent destructive-adjacent primaries)
     gets +8px between the stop and the send key. Knob: margin-right. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]):has([class*="_primary"] ~ [class*="_primary"]) > [class*="_trailing"] > [class*="_primary"]:has(~ [class*="_primary"]) {
    margin-right: 8px;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > :first-child {
    flex: 0 1 auto;
    min-width: 0;
    /* 2026-09-23 店主第三轮："左边那三个功能区挨得太近了，隔开一点点"。
       权限控件收窄 16px 后，📎 跟着整体左移、贴到了 ⌄ 上（实测墨迹间距只剩 ~3px）。
       工具道 gap 单列放宽到 8px（右簇仍 3px，保持焊在一起）。 */
    gap: 8px;
    /* The permission dropdown (Menu, side: top) pops upward from inside the
       tools lane; overflow hidden here would crop it, same as the row. Text
       ellipsis is handled by the trigger label itself. */
    overflow: visible;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] {
    flex: 1 1 auto;
    min-width: 0;
    gap: 3px;
    /* Must not clip the model dropdown; the model trigger clips its own label. */
    overflow: visible;
  }
  /* Permission / plan controls share the tools lane inside the a2-style
     'div.modes' container (class survives as 'css.modes'; audit doc §10.1 /
     E-1). The positional anchor '> :first-child > :nth-child(2)' was already
     off-target on rc.2 and dies entirely on a2, so the series re-anchors on
     the tools lane's modes container: '[class*="_tools"] > [class*="_modes"]'
     (live-verified on the rc.2 host: the modes div is a direct child of the
     tools lane, a grandchild of the row — a row-direct-child anchor matches
     nothing on either generation). The permission label uses the remaining
     tools width, while the lower-priority plan slot keeps an icon-sized
     target instead of stealing model width. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] {
    flex: 0 1 auto;
    min-width: 0;
    max-width: none;
    /* 2026-09-23 店主："左边那个权限的也缩一点点"：容器 gap 4→0。 */
    gap: 0;
    /* The permission Menu list (side: top) pops upward out of this lane;
       overflow hidden crops it. The trigger label clips its own text. */
    overflow: visible;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] > [class*="_trigger"] {
    flex: 1 1 auto;
    min-width: 28px;
    max-width: 100%;
    display: flex !important;
    overflow: hidden;
    /* 权限 trigger 自带内边距 + flex gap（图标与 ⌄ 之间），图标化后都是浪费：
       2026-09-23 按店主"缩一点点"归零（真机 44px 盒 → ~34px）。 */
    padding: 0 !important;
    gap: 0 !important;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] > [class*="_trigger"] > [class*="_triggerLabel"] {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap !important;
  }
  /* Slot wrappers such as the live plan chip are not trigger elements. Do
     not force them into an icon-sized box: their child button would overflow
     that wrapper and paint over PermissionSelect. Keep the wrapper intrinsic;
     the model lane below is the one that sacrifices width. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] > :not([class*="_trigger"]) {
    flex: 0 1 auto;
    min-width: 34px;
    max-width: max-content;
    overflow: visible;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] > [class*="_wrap"] > [class*="_chip"] {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap !important;
  }
  @container dsh-mobile-composer (max-width: 359px) {
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] > [class*="_trigger"] > [class*="_triggerLabel"] {
      display: none !important;
    }
  }
  /* 权限触发器（宿主 dsh-client-ui-permission-presets，样式哈希 iWlSmW_）自身带
     padding:0 4px 0 8px + gap:4px —— 与模型 chip 同款浪费（左 8px 是给文字留的）。
     2026-09-23 店主："左边那个权限的也缩一点点"。注意：它外面套了一层
     display:contents 包装（真机探针：modes[55,44] > div[contents] > root[55,44]），
     所以「_modes > _trigger」这类直接子代锚点命不中（上一版改了没反应），
     必须用哈希后代锚点；哈希变了整条自动失效，不会误伤别家。 */
  [data-mobile-nav="frame"] [data-phase] [class*="iWlSmW_trigger"] {
    padding: 0 !important;
    gap: 0 !important;
  }
  /* 2026-09-23 店主："权限的图标有点小，稍微大一点点，不然左边轻右边重"。
     宿主把图标包在 _triggerIcon 里、自己写死 14px（iWlSmW_triggerIcon svg
     的 width/height 都是 14px），与 + / 📎 的 16px 不齐。只放大那个包装里的
     svg：⌄ 箭头不在 _triggerIcon 内，不会被一起放大。盒子 28×28 不变（16 仍有余量）。
     注意：本文件是模板字符串，注释里**不能出现反引号**（会劈开 CSS）。 */
  [data-mobile-nav="frame"] [data-phase] [class*="iWlSmW_triggerIcon"] svg {
    width: 16px !important;
    height: 16px !important;
  }

  /* Model selector: flexible and shrinkable, but never clipped.
     The root must be overflow:visible so the dropdown menu can render.
     The trigger itself clips the label text. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="menu"]) {
    flex: 0 1 auto;
    min-width: 0;
    overflow: visible;
  }
  @container dsh-mobile-composer (max-width: 359px) {
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="menu"]) {
      flex-basis: auto;
    }
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="menu"]) > [class*="_trigger"] {
    display: flex !important;
    width: 100%;
    max-width: 100%;
    min-width: 0;
    overflow: hidden;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="menu"]) > [class*="_trigger"] > [class*="_triggerLabel"] {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap !important;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_root"]:has(> [class*="_trigger"]):not(:has(> [class*="_trigger"][aria-haspopup="menu"])) {
    flex: 0 0 auto;
  }

  /* Model switcher menu: was centered here with left:50% + translateX(-50%), but the
     host now PORTALS the menu to <body> (measured 2026-09-23: _7KE1Ra_menu, role=menu,
     position:fixed, parent=BODY, inline left/top), so this child-chain selector stopped
     matching and the rule had been dead. The re-anchor lives in JS instead —
     effects/model-menu-anchor.ts centers the panel on the trigger and clamps it to the
     viewport. Do not re-add a CSS rule here without checking the portal parent. */

  /* Phone reasoning-effort list is compact; the model catalog and the tablet stay
     host-sized. Measured on the real host bundle (dsh-client-ui-model-selection
     0.2.0-rc.2, 393x844, phone emulation): the effort pane renders 248px wide
     (its own min-width is 240px) while its four levels need far less.
     The two panes differ in the SHAPE of their radio list, and that difference is
     the only reliable discriminator (measured, same run):
       effort pane   DIV._surface_ri079_1._7KE1Ra_menu[role=menu]
                       > DIV._material_ri079_21
                       > button._7KE1Ra_option[role=menuitemradio]   <- DIRECT child
       model pane    DIV._surface_ri079_1._7KE1Ra_menu[role=group]
                       > DIV._material_ri079_21
                       > DIV._7KE1Ra_groups.scrollable[role=menu]
                           > SECTION._group_121p8_1[role=group] > button[role=menuitemradio]
     The host sets 「role: pane === "model" ? "group" : "menu"」, so the effort pane is
     the role=menu shell and its radios ARE direct children, while the catalog's sit
     two levels deeper. Requiring both halves — role=menu AND a direct-child radio —
     therefore selects the effort list and leaves the catalog at its host size.
     Neither half is safe alone: dropping the role also matches the catalog's inner
     _groups container, and matching radios as descendants selects the catalog shell.
     (Measured with each variant: the group/descendant form hit the catalog only.)
     「min-width: 0 !important」 is load-bearing: without it the host's own
     min-width 240px keeps the pane at 240 no matter what width is set. */
  @media (max-width: 767px) and (pointer: coarse) {
    [class*="_menu"][role="menu"]:has(> [role="menuitemradio"]),
    [class*="_menu"][role="menu"]:has(> [class*="_groups"] > [role="menuitemradio"]) {
      width: min(208px, calc(100vw - 32px)) !important;
      min-width: 0 !important;
      max-width: calc(100vw - 32px) !important;
    }
  }

  /* --- Fix composer row overflow at narrow widths (320px-360px) ---
     Force every direct child of the tools and trailing lanes to shrink,
     so they can fit within the available space without causing horizontal
     overflow. The fixed-size icon buttons are exempt: officially both are
     flex:none at a fixed size (plus 28x28, send 34x34) and must stay put,
     not participate in adaptation. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > :first-child > :not([class*="_add"]) {
    flex-shrink: 1;
    min-width: 0;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] > :not([class*="_primary"]) {
    flex-shrink: 1;
    min-width: 0;
  }
  /* Pin the plus button at the left edge of the tools lane: official
     flex:none 28x28, never squeezed by narrower viewports. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > :first-child > [class*="_add"] {
    flex: none;
  }
  /* The context meter in the trailing lane is another fixed-size icon
     control: its trigger is officially width:28px flex:none, but the root
     itself is shrinkable, so a squeezed root lets the trigger paint over
     the pinned send button. Keep the whole meter at its natural size; its
     trigger uses aria-haspopup="dialog", so the model-selector menu rules
     (keyed on "menu") still do not apply.
     GENERATION NOTE (issue #140, 2026-09-29): 0.1.7-rc.2 moved the
     ContextMeter out of this lane into the dock row under the card (next to
     the TPS stats pills) — on rc.2 NONE of the trailing-lane meter rules in
     this section match any more, and the trigger is back to its official
     ~22px-tall box. They stay for the 0.1.5/0.1.6 generations where the
     meter really rendered in the lane (structural anchors, inert elsewhere);
     the rc.2+ hit-area repair lives in the dock-row section below. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] > [class*="_root"] {
    flex: none;
    min-width: 0;
  }
  /* --- 右簇贴右：2026-09-23 重新对锚（模型胶囊改"只留图标"后暴露的旧账）---
     宿主把右簇（模型座位 standardControls / 麦克风 activity / 发送 primary）
     放进可增长的 trailing 车道，靠"某个成员带 margin-left:auto"把整簇顶到右缘。
     插件原来把吸收器挂在模型 root 上：
       > [class*="_trailing"] [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="menu"])
     但 0.1.7 的祖先链变成了
       trailing > standardControls(flex item) > div[display:contents] > _root > _trigger
     于是 root 只是 standardControls **内部**的 flex item，auto 外边距落在一个
     内容宽度的盒子里 ⇒ 等于失效。真机探针实测三者 ml 全 = 0px，就是铁证。
     2026-09-23 之前胶囊很宽、把车道填满，看不出来；胶囊一收成图标，右簇立刻
     塌到左边（发送 x≈316 → 224，右边空出 ~76px，店主一眼看出"位置被移了"）。
     修法：把吸收器改锚到「车道的第一个 flex item」，并只在模型座位在场时生效
     —— 那时宿主那条把 primary 的 auto 清零的规则也在生效，避免两个 auto 平分
     空隙；模型不在场（子代理视图）照旧由 primary 自己的 auto 收尾。
     justify-content: flex-end 是兜底：万一首个 child 是 display:none，auto
     无处可挂时仍能贴右（此时无 auto 外边距，flex-end 才起作用）。 */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"]:has([class*="_trigger"][aria-haspopup="menu"]) {
    justify-content: flex-end;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"]:has([class*="_trigger"][aria-haspopup="menu"]) > :first-child {
    margin-left: auto;
  }
  /* ContextMeter (JObwrW_ hash family) hugging the primary key. This single
     value is the whole spacing knob, and because the trigger box is centred on
     the ring ink it doubles as the ink offset:
       6px + margin-right = the sliver before the primary key = the ink's
       leftward shift. 0px (current) therefore shifts the ink 6px -- exactly the
       official lane gap, with no negative-margin trick left in the chain --
       while -6px pins the ink perfectly still and +8px was vetoed on
       2026-09-17 as "too much" (14px). The phone owner asked for a visible
       shift after 1px (-5px) proved imperceptible, and will re-tune this number
       by eye: change it and nothing else moves.
     Anchor on the unique aria-haspopup="dialog" trigger (no other composer
     control uses it), not the hashed class, so an upstream hash bump cannot
     silently unhook us. */
  /* （2026-11-06 审计 D2 复核：这三条**保留**）0.1.7-rc.2 起宿主把 ContextMeter
     移进了输入卡下方的 data-composer-dock 行，官方 DOM 里 trailing 车道已经没有
     aria-haspopup="dialog" 触发器，所以这三条对官方布局是 no-op。但它们服务的是
     第三方模型座位插件（tests/third-party-model-seat.test.ts 明确钉住「座位规则不得
     碰官方 pill」）；该插件不在本机，删掉等于拿一个活跃的集成去赌，风险不对等。
     若将来确认第三方座位也不再渲染 dialog 触发器，再把这三条一起删。 */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] > [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="dialog"]) {
    margin-right: 0px;
  }
  /* The model pill joins the same right cluster: its margin-left:auto absorbs
     ALL trailing slack, so the adaptive void sits between the tools lane and
     the pill (visible on wide phones/tablets), while [pill][meter][send] stay
     welded together at the right edge on every width. Descendant combinator
     on purpose: the pill root sits behind a display:contents wrapper, so a
     direct-child combinator silently misses (probe-verified). Within the
     trailing lane aria-haspopup="menu" belongs to the model trigger alone. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="menu"]) {
    margin-left: auto;
    margin-right: -4px;
  }
  /* Grow only the invisible trigger BOX, never the ring ink: 24x24 -> 28x34.
     The WIDTH is capped at 28 by pure geometry, not by taste: the box is
     centred on the ink, and the primary key's hit box begins 14px right of the
     ink's centre, so 28 is the widest box that can reach that boundary without
     stealing a single pixel from the destructive key (the current 1px sliver
     is the spacing knob on the root rule above); the same arithmetic puts the
     left edge on the model pill's edge. The 34px HEIGHT is free: the primary
     key is already the tallest control in the lane, so the box cannot overlap
     anything vertically and the row height does not move. Hit area 576 -> 952
     square px (+65%) with the ink within 1px of its old spot (probe-asserted),
     and the ring's ink stays at its official 14px -- enlarging it is rejected
     as attention-grabbing. Knob: height can drop to 28 if the tap halo should
     be a circle rather than a stadium. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] > [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="dialog"]) > [class*="_trigger"] {
    width: 28px;
    height: 34px;
    padding: 0;
  }
  /* Slack-absorber priority in the trailing lane: model pill > meter > send.
     Exactly one element carries margin-left:auto so the adaptive void always
     sits BEFORE the welded right cluster, never inside it. The meter itself
     never had an auto before 2026-09-06: in subagent sessions the model seat
     is officially absent (the parent pins the model), and zeroing the send's
     auto on the meter's aria-haspopup="dialog" then left NOTHING to absorb
     slack -- the whole right cluster hugged the lane's left edge (user
     screenshot). Fix: when no model pill renders, the meter root becomes the
     absorber, welding [meter][send] at the right edge like the main view's
     [pill][meter][send]; the send's auto only survives when neither renders. */

  /* --- rc.2+ 的第二个失效面：子代理 composer 里环锚点回不到发送键左边（2026-10-12）---
     上面那条「无模型胶囊时由 ContextMeter 当吸收器」的兜底，在 **0.1.7-rc.2+** 上
     再也匹配不到：宿主已经把 ContextMeter 从 trailing 车道搬进卡片下方的 dock 行
     （实测路径 … > [class*="_card"] > [class*="_root"] > [class*="_dock"] > span.JObwrW_root），
     它不再是车道的子元素，「:has(> [class*="_trigger"][aria-haspopup="dialog"])」落空。
     后果（headless 393×844 实测，主/子两视图同机对比）：子代理会话里模型胶囊整个不渲染，
     「standardControls」塌成 0×0 且 margin-left:0，于是车道里唯一带 auto 的是发送键自己，
     插件注入的环锚点 span[data-mobile-nav="stats-ring-reserve"]（普通流内元素）被留在
     车道左缘 —— 环 x=127，而主会话同一元素 x=310、发送键在 333：**188px 空档**，
     用户看到的就是「上下文表跑到左边去了」。
     修法与 #191 同源（同一根因族：rc.2 把 meter 搬走后，车道里的 auto 归属没人接管）：
     没有模型胶囊时让**环锚点**顶替 meter 当吸收器，并把发送键的 auto 清零 ——
     不清零的话两个 auto 会平分空隙，环同样回不到键边。
     门控与上面那条兜底完全一致（车道里没有 aria-haspopup="menu"），所以主会话
     （模型胶囊在场）零改动。 */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"]:not(:has([class*="_trigger"][aria-haspopup="menu"])) > [data-mobile-nav="stats-ring-reserve"] {
    /* !important 不可省：compat 层有一条 [data-mobile-nav="stats-ring-reserve"]
       { margin: 0 2px 0 0 !important }。两条都 important 时先比特异性 —— 本选择器
       远高于那条裸属性选择器，加 !important 就能赢；不加则被它压成 margin-left:0。
       2026-10-12 受控实验实测：不加 → 环仍停在 x=127、发送键反被拉到 150（188px 空档
       只是从「环与键之间」搬到「键的右侧」）；加 → 环 310 / 键 333，正是期望值。 */
    margin-left: auto !important;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"]:not(:has([class*="_trigger"][aria-haspopup="menu"])) > [class*="_primary"] {
    margin-left: 0;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] > [class*="_primary"] {
    flex: none;
    margin-left: auto;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"]:not(:has([class*="_trigger"][aria-haspopup="menu"])) > [class*="_root"]:has(> [class*="_trigger"][aria-haspopup="dialog"]) {
    margin-left: auto;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"]:has([class*="_trigger"][aria-haspopup="menu"], > [class*="_root"] > [class*="_trigger"][aria-haspopup="dialog"]) > [class*="_primary"] {
    margin-left: 0;
  }
  /* Issue #191 — the subagent running form (stop + send, both _primary) has
     NEITHER of the zeroing rule's two gates: ModelSelect renders nothing in an
     addressed subagent session (no aria-haspopup="menu" in the lane) and the
     meter lives in the card's dock row since rc.2 (no _root > dialog trigger
     in the lane either). Both primaries therefore keep the auto margin from the
     rule above, and flex SPLITS the free space between the two auto margins —
     the stop key lands mid-lane with a void on both sides of it.
     Same recipe as the model-present case (:707-712): zero every auto so no
     element competes for the slack, and let justify-content pin the whole
     cluster right. Zeroing alone would hug the LEFT edge instead, so both
     halves are required. Scoped to the dual-primary form, so the main
     session's single-primary path keeps its auto untouched. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]):has([class*="_primary"] ~ [class*="_primary"]) > [class*="_trailing"] {
    justify-content: flex-end;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]):has([class*="_primary"] ~ [class*="_primary"]) > [class*="_trailing"] > [class*="_primary"] {
    margin-left: 0;
  }

  /* --- ContextMeter hit area on 0.1.7-rc.2+ (issue #140) ---
     The stats-line overlay parks the ring in the composer card's trailing
     lane (right cluster next to the send key — a deliberate 2026-09-23
     placement, kept per the reporter's confirmation at acceptance). The
     official trigger is 16x20px, far under the touch minimum. Regrow the
     hit area IN PLACE with a transparent ::after (the 📎 recipe).
     2026-09-29 acceptance, final geometry (headless-measured): the ring
     svg and its reserve are set to 18px (compat.css.ts — 16px was too
     small to aim, 24px/20px too big, the reporter settled on 18px), the
     width growth is absorbed by the lane's left slack so the key gaps
     stay 6px/5px, and the hit box is a SYMMETRIC 26x26 square
     (inset -4px) keeping the generous touch area around the smaller
     ring — 2px/1px clearance to the model and send keys. The track is
     deepened to 25% black (compat.css.ts) so the donut reads as a
     meter, not a spinner.
     Knobs: the svg/reserve size (compat.css.ts) and this inset; the box
     must stay a square hugging the ring, its edges clamped by the two
     neighbouring keys. The dock container owns only this one dialog
     trigger (the TPS stats pills render plain text), so a scoped
     aria-haspopup="dialog" anchor cannot cross-match anything; the DOM
     ancestry (ring inside the dock container) is unchanged by the
     overlay's absolute positioning. */
  [data-phase] [class*="_dock"] [class*="_trigger"][aria-haspopup="dialog"] {
    position: relative;
  }
  [data-phase] [class*="_dock"] [class*="_trigger"][aria-haspopup="dialog"]::after {
    content: '';
    position: absolute;
    inset: -4px;
  }

  /* --- Third-party model seats (issue #60: @hytime/dsh-thinking-effort) ---
     A seat registered on conversation.input.model replaces the official pill,
     so the trailing lane no longer contains an aria-haspopup="menu" trigger:
     the pill absorber rule above never matches, and the meter fallback below
     would split the slack with the seat (two auto margins share it), leaving
     the seat stranded mid-lane. Worse, in the seat's open state the root's
     only child is the absolutely positioned panel, so the root collapses to
     zero width and the panel's right:0 anchor (width min(336px, 100vw - 32px))
     sweeps 336px leftward from wherever the stranded root sits — 230px off
     screen at 393px (reporter-measured: root x=106, panel left=-230; with our
     stylesheet disabled the root sat at x=339 and the panel at +3, which pins
     the blame on our injection). Both repairs anchor on the plugin's own
     stable data-seat-* markers (identical across v0.2.3-v0.3.7) and leave the
     official pill untouched:
     1. the seat root stretches across the trailing lane with its content
        pushed to the right edge, so the closed chip welds onto the
        [meter][send] cluster AND the grown root consumes all free space,
        which zeroes the meter fallback's margin-left:auto (flexible lengths
        resolve before auto margins — no double void). The root is also made
        position:static so the panel below anchors to the composer card
        instead — the root is 0-width while the panel is open, so any
        root-relative offset is meaningless;
     2. while the panel is open its anchor is laid over the composer card
        (left:0/right:0 against the card's padding box + an auto-margin
        centre), so the panel is centred on the card, never rides the
        collapsed root and never leaves the viewport.

     ── 2026-10-04, thinking-effort 0.3.7: the old centring recipe had to go ──
     Repair 2 used to be 'left:50%; right:auto; transform:translateX(-50%)'.
     That recipe only worked while the plugin positioned nothing itself: a
     mobile viewport left the panel hanging off whichever edge the collapsed
     root sat near. 0.3.7 added its own narrow-screen clamp, which writes an
     INLINE 'left' (390px phone, new chat: root x=122, inline left=-106px —
     i.e. 16px, exactly the right place). Inline 'left' wins over the
     stylesheet, so the recipe's 'left' became dead weight while its
     'transform' kept firing, shifting the panel half its width further left:
     x = 122 + (-106) + (-168) = -152px, off screen by 152px — the reproduced
     bug. Two layers each half-applied. The fix keeps repair 1 (the stretch
     is still what welds the closed chip onto the [meter][send] cluster) and
     replaces repair 2 with the card-anchored recipe above; 'transform:none'
     is what neutralises the stray translateX, and 'left:0' is '!important'
     because it must beat that inline value. Panel width stays the plugin's
     own (336px, capped at 100%) so the Off/High/Max ticks keep their
     designed spacing.

     The panel opens bottom:calc(100% + 8px) above the card, but the card is
     only 70-108px tall on a phone while the panel is 208px, so it always
     overflows upward — that is the plugin's own desktop behaviour and is
     kept. What is NOT acceptable is overflowing the VIEWPORT, so three
     guards follow (the inner listbox, the keyboard-short phone, landscape).
     Every guard stays inside this mobile media query: desktop untouched. */
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [data-seat-root] {
    flex: 1 1 auto;
    justify-content: flex-end;
    /* Keep parked here rather than in a second rule: the panel below anchors
       to the card, not to this root. */
    position: static !important;
  }
  [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [data-seat-root] > [data-seat-panel] {
    left: 0 !important;
    right: 0 !important;
    max-width: min(100%, 420px) !important;
    transform: none !important;
    margin-left: auto !important;
    margin-right: auto !important;
  }

  /* Guard 1 — the panel's inner model listbox opens upward (bottom:58px
     inside the panel) with max-height:min(220px, 100vh - 96px). On a short
     screen that ceiling is taller than the room above the panel, so the
     listbox pokes past the viewport top (320x568: menu y=-41). Clamp it to
     half the viewport minus the panel's own 58px offset + padding. */
  @media (max-height: 700px) {
    [data-seat-model-menu] {
      max-height: min(220px, calc(50vh - 110px)) !important;
    }
  }

  /* Guard 2 — with the on-screen keyboard up (portrait, ≤505px tall) there
     is not even 208px of room above the card. Let the whole panel scroll
     inside itself instead of escaping the top; children keep their natural
     height so the slider and its ticks are never squashed. */
  @media (orientation: portrait) and (max-height: 505px) {
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [data-seat-root] > [data-seat-panel] {
      max-height: calc(50dvh - 45px) !important;
      overflow-y: auto !important;
      overscroll-behavior: contain !important;
    }
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [data-seat-root] > [data-seat-panel] > * {
      flex: 0 0 auto !important;
    }
  }

  /* Guard 3 — landscape: above the card there are only ~156px (the card
     sits low, the panel is 208px), so an upward opening can never fit.
     Detach the panel into a bottom-docked sheet instead; it floats clear
     of the card and the viewport top. */
  @media (orientation: landscape) {
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [data-seat-root] > [data-seat-panel] {
      position: fixed !important;
      left: 16px !important;
      right: 16px !important;
      bottom: 12px !important;
      top: auto !important;
      transform: none !important;
      margin: 0 auto !important;
      max-width: min(100%, 420px) !important;
    }
  }

  /* 压掉浏览器默认的淡蓝 tap 高亮（店主 2026-09-23："单纯点击图标，出现一个淡蓝色
     的原始的点击画面"）。读源码取证：宿主头部那几个包（dsh-client-ui-subagent /
     agent-preset / dsh-experimental-client-ui-agent-team / jobs）**都没有 :active、
     也没有任何 tap-highlight 处理**，触摸设备上点"标准模式 / Agent Team / 1 个子代理 /
     对话·轨迹"就会叠一层原始高亮；我们输入区的控件早已处理（见上面 file-upload 那组）。
     做法与输入区同源：高亮透明，按下反馈交给宿主自己的 :hover/:active token
     （那几个包各有 2~9 条 :hover 规则，触摸时 Chromium 会套用）。 */
  /* 覆盖范围放宽：宿主有些控件不是 button（实测输入区里就有 [role=button]、带
     tabindex 的 div 形态），所以三类一起收。 */
  [data-mobile-nav="frame"] [data-phase] header button,
  [data-mobile-nav="frame"] [data-phase] header [role="tab"],
  [data-mobile-nav="frame"] [data-phase] header [role="menuitem"],
  [data-mobile-nav="frame"] [data-phase] header [role="button"],
  [data-mobile-nav="frame"] [data-phase] header [tabindex],
  [data-composer-card] button,
  [data-composer-card] [role="button"],
  [data-composer-card] [tabindex] {
    -webkit-tap-highlight-color: transparent;
  }

  /* 深色下顶栏与页面底色的断层（issue #176「减轻顶部纯黑区域与网页头部的突兀色差」/
     2026-10-11 真机反馈：手机上头部呈灰黑一块，跟上面那行系统时间栏分得太开）。
     实测（393×844，真实会话，深色）：page/body 与 frame 都是 #151517（--dsw-alias-bg-base），
     而宿主会话头部自带层色 #232324，头部上方还夹着一条跟随页面底色的安全区带
     ⇒ 「深色带 → 较亮头部 → 深色内容」三段断层。
     处理：手机档（本块在移动媒体查询内）把头部底色并到页面底色，层次改由分隔线与内容承担；
     浅色档宿主两头同为白、本来就没有断层，不参与；桌面档不碰。
     宿主深色标记挂在 body 上（实测设 body[data-ds-dark-theme] 即切到 #151517），
     html 上若也挂同一个标记一并覆盖。 */
  body[data-ds-dark-theme] [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]),
  html[data-ds-dark-theme] [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) {
    background-color: var(--dsw-alias-bg-base, #151517) !important;
  }
  /* 壁纸兼容（issue #228）：同一个插件把 --dsw-alias-bg-base 也置为 transparent
     （见上方深色顶栏规则）。深色下顶栏用该令牌与页面同色，令牌被清空后顶栏
     失去底色，消息滚动区从标题行下方穿过。壁纸启用时用该令牌自身的深色静态
     定义补回原色；浅色档通用规则已经用未被覆盖的 --dsw-alias-bg-layer-1，
     不需要新规则。门控含 data-ds-dark-theme，特异性 (0,4,2) 高于上方深色
     规则的 (0,3,2)，不依赖源码顺序。 */
  /* @patch
     id: wallpaper-header-fill
     for: deepseek-harness-background 0.6.x 的 body[data-dsh-bg]（壁纸启用时把 --dsw-alias-bg-base 置为 transparent）
     why: 深色顶栏以该令牌与页面同色，第三方插件把它清空后顶栏失去底色，滚动内容从标题行穿过
     until: 上游提供不透明的面板填充接缝，或不再把 --dsw-alias-bg-base 置空——届时本块删除
     test: tests/wallpaper-surface-fill.test.ts
  */
  body[data-ds-dark-theme][data-dsh-bg] [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) {
    background-color: var(--dsw-static-neutral-bluish-950, #151517) !important;
  }
  /* 头部 UI 的按下反馈（店主 2026-09-23："是头部 UI，没有触发反馈"）。
     取证：头部四个宿主包 :active 全为 0，反馈只挂 :hover。
     ⚠ 第一版我给整颗 button 上 background-color，店主实测"胶囊过宽、跑到子代理下面"
     —— 因为 button 盒比可见胶囊大（芯片文字只占盒的一部分）。所以改成**不改几何**的
     按下效果：整体压暗（.92 ≈ 宿主 token 的观感强度；太淡店主会觉得"没变"）。胶囊类的视觉仍由宿主自己的 chip 背景负责。
     不用 position/伪元素：头部芯片里挂着宿主的弹层，改 position 会挪动包含块。 */
  /* Scoped to the popover hosts (2026-12): a plain header button (the drawer
     toggle, Files) now gets the global press scale + its own host background,
     so dimming it here would stack two signals on one press. The chips below
     cannot scale — they host the host's popover — and they are the ones the
     owner reported as 「头部 UI，没有触发反馈」, so they keep the dim. */
  [data-mobile-nav="frame"] [data-phase] header [role="tab"]:active,
  [data-mobile-nav="frame"] [data-phase] header button[aria-haspopup]:active,
  [data-mobile-nav="frame"] [data-phase] header button[aria-expanded]:active {
    /* opacity, not filter: filter repaints AND creates a containing block, and
       the host hangs its popover inside these chips — the popover jumped on
       press. opacity creates a stacking context only, so the chip dims without
       moving anything. */
    opacity: .82;
  }
  /* 头部那些 v 的翻转：**标准模式那个现在会翻** —— 规则在本文件「DSHA 集成层：预设 chip」
     那一块（搜 data-dsha-agent-preset="header" 的 svg:last-of-type 两条）。这里留一段纠正记录，
     免得后人被已经作废的旧结论误导：

     · 旧结论（同日早先写的）称"本 WebView 里该 svg 的 CSS transform 完全失效"——**错的**。
       真因是预设 chip 的 > svg 上有一条我们自己写的
       [data-dsha-agent-preset="header"] > svg { transform: none !important }（DSHA 集成层拿它把
       图标拉回静态流）。**内联 transform: rotate(45deg) 没带 !important，被那条压掉**，
       于是量出"盒子不变、computed 仍是 none"，被我误判成 WebView 不吃 CSS transform。
     · 子代理 chip 的 v 一直是宿主自带：dsh-client-ui-subagent 的
       .<hash>_disclosure svg{...transition:transform .12s} + 类 .<hash>_disclosureOpen svg{
       transform:rotate(90deg)}。哈希前缀随宿主换代就变，别把类名写死进规则。
     · 禁止对头部 svg 写通配规则（header svg{...} / [class*=chevron]{...}）：那会覆盖子代理 chip
       自己的 triggerOpen 状态，出现"修一个压掉另一个"（这正是当时反复翻车的原因）。 */
  /* --- Composer vertical slack on mobile (0.1.6 host) ---
     The host's own .card padding-top:8px + gap:12px and .row padding leave 29px of pure
     blank space in a 98px single-line card (measured). Only the vertical slack is trimmed;
     horizontal padding and both hit targets stay untouched. Scoped to the active phase on
     purpose: the hero composer's input carries the host's own min-height floor, and trimming
     it there re-creates the clip/scrollbar defect recorded under Pitfalls「hero 输入框下限」. */
  /* DSHA：输入卡片自身留白偏大。宿主那两声明全出自它自己的
     dsh-client-ui-conversation（.uV2eYG_card 是 padding-top:8px + gap:12px，
     .uV2eYG_row 再吃 padding:2px 8px 6px），单行输入时卡片 98px 里有 29px
     是纯空白。手机上只压纵向留白（真机实测 moderate 档）：
       卡片 98 -> 78、编辑器 36 -> 32、按钮行 42 -> 36、文字底到按钮顶 29 -> 19px。
     横向 padding（8px）与两个按钮尺寸（28/34px）一律不动，触控目标不变；
     编辑器仍是可增长的多行框（max-height 336px），只是单行时不再垫高。 */
  /* 输入框字号（owner 2026-11-05 真机：「输入框的字很大」，收到 14px）：
     宿主给粗指针设备的下限是 @media (pointer:coarse) 的
     .uV2eYG_card{font-size:max(16px, var(--dsh-content-font-size,14px))}，
     那是给 iOS 聚焦放大留的保险；Android 没有这个限制，13–14px 才是宿主
     自己的字号轴默认值。这里把卡片字号拉回字号轴（默认 14px，用户在
     「字号大小」里调大仍然跟随），编辑器与镜像层都继承它。
     iOS 不受影响：misc.css 的 html[data-mobile-nav-ios] 那条直接写在
     [contenteditable] / textarea 上（16px !important），元素自身声明
     永远压过继承值。 */
  [data-mobile-nav="frame"] [data-phase] [data-composer-card] {
    font-size: max(14px, var(--dsh-content-font-size, 14px)) !important;
  }
  [data-mobile-nav="frame"] [data-phase="active"] [data-composer-card] {
    padding-top: 2px !important;
    gap: 4px !important;
  }
  [data-mobile-nav="frame"] [data-phase="active"] [data-composer-card] [class*="_row"] {
    padding: 0 8px !important;
  }
  [data-mobile-nav="frame"] [data-phase="active"] [data-composer-card] [data-composer-input],
  [data-mobile-nav="frame"] [data-phase="active"] [data-composer-card] [class*="_scroll"] {
    min-height: 28px !important;
    padding-top: 2px !important;
  }
  /* --- Session header on mobile（宿主 ≥0.2.2-rc.1，单套规则）---
     0.2.2 DOM（dsh-client-ui-conversation 的 ConversationHeader + 会话头槽）：
       header.wSkVaW_header（grid: auto minmax(0,1fr)）
         > div.headerLeading[data-conversation-header-leading]（grid-area 1/1，内含 conversation.header.leading 槽）
         > div[data-slot="conversation.session.header"]（display:contents）
             > div.titleRow（grid-column 2）> titleCluster（crumbs + headerActions）、headerUtilities、headerCorner
             > div.tabs（grid-column 1/-1）> div.viewTabs[role="tablist"][data-conversation-tabs] + viewsMoreAnchor
     插件的 toggle / files 由 conversation.session.header.actions 槽渲染进 headerActions，再绝对
     定位到 header 两角（header 是包含块）。标题的住所在 titleRow 自己身上，读宿主的
     --dsh-frame-leading-clearance（见下方 titleRow 条），不靠座位格的宽度。
     锚：会话顶栏一律写 header:has([class*="_headerLeading"])。0.2.2 起它已不是代际门，而是
     「这是会话顶栏、不是提问卡 Mbwy4a_header」的结构锚（pitfalls「提问卡顶栏误伤」）；唯一不带
     这个锚的是「header:has(> *)」行高地板——它同时管着提问卡的 header，改锚会改提问卡几何。
     三代（0.1.5 / 0.1.6-alpha.2 / 0.2.0-rc）叠加规则于 2026-11-05 合并为本块；删除清单与宿主
     证据见 docs/handover/2026-11-05-3.4.0-css-header-worker.md。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) {
    /* 标题让位改读宿主变量：宿主 titleRow 自带
       padding-inline-start: max(0px, calc(var(--dsh-frame-leading-clearance,0px) - 20px))，
       frame[data-sidebar-drawer] 时宿主把变量设 84px（html 无 data-platform 时 48px），按宿主自己
       「header 左内边距 20px」的几何推算。本插件 header 左内边距是 8px、开关 28px 坐 left:8，
       标题行需要 22px（标题字左缘约 x=43，开关右缘 36）⇒ 变量取 42px。写在 header 上而不是
       frame 上：只有本顶栏这一个消费方会读到，frame 下其它读该变量的面不受影响。 */
    --dsh-frame-leading-clearance: 42px;
    /* 宿主 header 自带 padding: 10px 28px 0 20px 与 min-height:76px（内容只有 ~69px，
       贴底定位的状态 chip 会被底部空白顶下去）。手机上贴住内容高度、两侧 8px。 */
    padding-top: 0 !important;
    padding-left: 8px !important;
    padding-right: 8px !important;
    min-height: 0 !important;
    /* 头部弹层与绝对定位的 chip / 角落按钮都以 header 为包含块。 */
    position: relative !important;
    /* 不透明且压在消息流之上，两者缺一不可：宿主顶栏没有底色，而消息流是后续兄弟，
       会画到顶栏上面（2026-10-07 三张 headless 截图：透明→标题行透出内容；不透明但不抬层
       →与透明逐字节相同；不透明+抬层→与原样逐像素一致）。滚动盒从下面穿过是因为上方
       「selection-drag autoscroll ramp」把它上提了 --mobile-nav-header-h。
       层序（0.2.2 实测值）：消息流横幅 1、composer 座位 9（.wSkVaW_composerSeat）、
       本顶栏 10、全屏右侧栏面板 11、宿主 AppFrame 的弹层通道 overlayLayer 20、
       本插件遮罩/弹层 55+、抽屉/菜单 1000+。顶栏只须高过 composer 座位（9），
       不能高过右侧栏面板——面板是 top:0 的整张 sheet，顶栏一压上去，面板自己的
       标签条（文件 × + 与分屏/退出全屏/面板三个按钮）就被不透明顶栏盖住
       （真机 2026-11-05：打开文件面板后标签条整条不见，退出文件夹才随重排露出）。 */
    background: var(--dsw-alias-bg-layer-1, #fff) !important;
    z-index: 10 !important;
  }
  /* hero 相位的空头部：0.2.2 的 headerBlank 只去边框与最小高、不隐藏，空头部仍占一条；
     手机 hero 的抽屉入口是 FAB，这一条整个藏掉（宿主 display 不带 !important，本表最后加载）。 */
  [data-mobile-nav="frame"] [data-phase] header[class*="headerBlank"] {
    display: none;
  }
  /* 座位格（headerLeading）：手机档这一格是插件自己的抽屉开关（绝对定位 left:8），
     宿主 conversation.header.leading 槽里的控件必然与它叠在一起，按槽名显式藏掉；
     座位格本身塌成 0 宽。padding 归零同时压掉第三方兼容层误标进来的预留
     （@linxin666/dsh-web-all 按 0.1.5 结构注入 padding-inline-end:44px）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) > [data-conversation-header-leading] {
    display: flex !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    box-sizing: border-box;
    width: auto !important;
    min-width: 0 !important;
    padding: 0 !important;
    gap: 0 !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-slot="conversation.header.leading"] {
    display: none !important;
  }
  /* 标题行记座位（pitfalls「header 座位归属」）：几何补偿挂在会被布局约束的 titleRow 上，
     座位格被谁塌掉都不影响标题落点。值 = 宿主同一公式，变量由上面 header 条给出（42 ⇒ 22px）；
     兜底也写 42px，变量缺席时像素不变。!important 防第三方 padding 简写把它清零。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleRow"] {
    box-sizing: border-box !important;
    padding-left: max(0px, calc(var(--dsh-frame-leading-clearance, 42px) - 20px)) !important;
  }
  /* 右侧两格在手机上都让给插件的 files 按钮：headerCorner 是「右侧栏展开」入口
     （手机上右侧栏就是 Files 面板，与 files 按钮重复，且 margin-right:-16px 会从按钮右侧漏一角），
     headerUtilities 在 0.2.2 及更早只装会话日志导出（抽屉品牌行已有同一入口）⇒ 整条藏掉。
     0.2.3-alpha.1 起宿主的 Session panel 入口也注册进这个槽（issue #304），那时由下面
     header-session-panel-seat 那块按「含不含入口」另行放行。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleRow"] > [class*="_headerCorner"],
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerUtilities"] {
    display: none !important;
  }
  /* @patch
     id: header-session-panel-seat
     for: dsh-client-ui-session-panel 的 SessionPanelToggle（conversation.session.header.utilities 槽里的 [data-session-panel-toggle]，0.2.3-alpha.1 起）
     why: 该槽在本插件的手机档被上一条整条 display:none（当时只装会话日志导出等）；0.2.3-alpha 把 Session panel 入口加进同一个槽，整条藏＝子代理 / 共享任务 / 后台任务在手机上静默不可达（抽屉与行菜单都不覆盖这三类）。槽位树由宿主 React 拥有，本插件不能搬节点，只能靠 CSS 让这一个条目回到标题行里
     until: 宿主给 Session panel 提供手机档的独立座位，或把 utilities 槽拆出单一动作位——届时删本块
     test: tests/a2-header-gating.test.ts
  */
  /* 托盘回到流里，坐在标题簇与 files 之间（比上一条多一个 :has，特异性 (0,5,1) 压过它）。
     右侧 46px 就是 files 的座位预留，从标题簇搬过来（下一条把它归零），两处不许叠加；
     手机档同步收到 34px。左侧 8px 是 44px 热区的缝：热区向左扩 8px 正好吃掉它，不压标题簇尾格。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerUtilities"]:has([data-session-panel-toggle], .dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) {
    display: flex !important;
    margin-left: 8px !important;
    margin-right: 46px !important;
  }
  /* DSH Tavern 自定义顶栏：手机端由脚本按标题行宽折算槽位，utilities 内都是固定尺寸图标按钮，
     必须保持 flex: 0 0 auto（不得被压窄后借助 justify-content: flex-end 向左溢出与 _headerActions 重叠）；
     当 [data-conversation-header-corner] 按钮在场时，tavern.css 已隐藏浮动的 [data-mobile-nav="files"]
     （角落按钮回到 flex 流，极简游玩态两颗均隐藏），此时 utilities 不再为 files 预留右侧 34/46px 空洞。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerUtilities"]:has(.dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle):has(.dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) {
    flex: 0 0 auto !important;
    min-width: 0 !important;
    margin-left: 0 !important;
  }
  body.dsh-tavern-shell-active [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has([data-conversation-header-corner] button) [class*="_headerUtilities"]:has(.dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) {
    margin-right: 0 !important;
  }
  /* 托盘里放行 Session panel 入口与酒馆自定义顶栏入口。宿主 ⋯ 会话菜单是 headerUtilities 的直接孩子
     （没有 data-slot 包装），第三方工具条在孩子是槽容器；槽容器按槽名锚（不写裸 [data-slot]，否则会连
     入口内部的小圆点槽一起匹配）。:has 兜住给条目套 [data-slot-item] 的 0.2.3+/0.3.x 宿主。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerUtilities"] > :not([data-slot]):not([data-session-panel-toggle]),
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-slot="conversation.session.header.utilities"] > :not([data-session-panel-toggle], .dsh-tavern-header-items, .dsh-tavern-header-settings, .dsh-tavern-export-menu, .fork-gal-toggle, .dsh-card-stage-toggle, .fork-bgm-chip):not(:has([data-session-panel-toggle], .dsh-tavern-header-items, .dsh-tavern-header-settings, .dsh-tavern-export-menu, .fork-gal-toggle, .dsh-card-stage-toggle, .fork-bgm-chip)) {
    display: none !important;
  }
  /* 44px 触控热区（2026-10-25 owner 指定）：宿主的 Session panel 入口只有 28×28，按本插件
     toggle / files 的同口径外扩 8px（base.css 的 ::after 条）。两颗按钮本体相距 8px（390 实测
     320..348 与 356..386），所以两个热区在中间那条缝上相叠 8px——files 带 z-index:2 在上，
     相叠段归它，入口本体与右侧热区都拿得到。
     position:relative 是热区的包含块，宿主 .trigger 自带同一行；这里复写是因为**一旦它缺席，
     ::after 会以 position:relative 的 header 为包含块，inset:-8px 直接变成整条顶栏的透明遮罩**，
     把标题、页签、两角按钮的点击全部吞掉——比没热区更糟，且症状看起来像「顶栏失灵」而不是本补丁。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-session-panel-toggle] {
    position: relative !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-session-panel-toggle]::after {
    content: '' !important;
    position: absolute !important;
    inset: -8px !important;
  }
  /* 尾巴预留改记在托盘上（pedigree 同 pitfalls「header 座位归属」：补偿挂在会被布局约束的那一侧），
     托盘在场时标题簇的 46px 归零，两处不许叠加。托盘缺席＝0.2.2 及更早宿主、或没装 session-panel
     包，簇维持原值。本条 (0,5,1) 压过簇共用档与手机档同形规则（手机档的对偶见该块）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has([data-session-panel-toggle], .dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) [class*="_titleCluster"] {
    margin-right: 0 !important;
  }
  /* 两角按钮：toggle 左上、files 右上，同一个包含块（header），随 frame 的安全区一起移动。
     files 在流里到不了右上角（宿主给空 utilities 座位留了尾巴），绝对定位同时把它的流宽还给
     标题道。纵向不写死 top（2026-11-05 自适应）：top:auto 让两颗按钮停在静态位置——它们是
     headerActions（align-items:center）的弹性子项，静态位置就是动作行的纵向居中线，而动作行
     与标题同在 titleCluster 里居中，所以无论字号缩放、WebView textZoom 还是行高怎么变，
     按钮都与标题同心（旧的 top:6 / 2 / 5 是 14px 字号下的魔数，真机放大字体后图标偏上）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-mobile-nav="toggle"] {
    position: absolute !important;
    left: 8px !important;
    top: auto !important;
    bottom: auto !important;
    z-index: 2 !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-mobile-nav="files"] {
    position: absolute !important;
    right: 8px !important;
    left: auto !important;
    top: auto !important;
    bottom: auto !important;
    z-index: 2 !important;
    width: 36px !important;
    height: 36px !important;
    flex: 0 0 36px !important;
  }
  /* 标题簇：标题 + 动作行一条 flex。右侧 46px 预留是承重值（pitfalls「header 拥挤」：files 是
     right:8 的 36px 盒，预留不足时尾部 chip 会被按钮压住、点 chip 尾巴打开文件面板），且记在
     margin 上——簇是 overflow:auto 的滚动容器，裁剪线在 padding box，padding 预留挡不住溢出。
     簇内间隙 4px（手机档 6px，见下）。overflow-x:auto 是极端字体下的溢出守卫，放得下时惰性；
     手机档另由 html body 条改回 visible（1f8089c）。
     0.2.2 的簇还带 mask-image 右缘渐隐（wSkVaW_titleCluster）：遮罩按簇的边框盒绘制，会把
     座位在簇外的绝对定位后代一起抹掉——真机 2026-11-05：左上开关只剩右缘一条「]」、右上文件
     按钮整个不见、计数 chip 被切。overflow:visible 管不到遮罩，这里直接撤掉；标题截断由
     crumbCurrent 的省略号负责。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleCluster"] {
    -webkit-mask-image: none !important;
    mask-image: none !important;
    display: flex !important;
    flex-wrap: nowrap !important;
    flex: 1 1 auto !important;
    width: auto !important;
    max-width: none !important;
    min-width: 0 !important;
    min-height: 40px !important;
    padding-right: 0 !important;
    margin-right: 46px !important;
    gap: 0 4px !important;
    justify-content: flex-start !important;
    align-items: center !important;
    overflow-x: auto !important;
  }
  /* 把子代理 chip 与 header 之间的祖先钉成 static：绝对定位的 chip 以最近的已定位祖先为包含块，
     别的插件给 headerActions 加 position:relative 就会挪走它（chip 现走自然流，这条仍防将来
     重新绝对定位时被抢包含块）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleCluster"] > [class*="_headerActions"] {
    position: static !important;
  }
  /* 第三方兼容层（@linxin666/dsh-web-all）把簇里的按钮注入 min-width/min-height:44px，
     toggle/files/chip 被顶成 44、三心不齐；这里把外来下限归零（子代理 chip 现在走宿主自己的
     自然流盒模型，没有本插件的专条供给，所以不豁免它）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleCluster"] :is(button, [role="button"]) {
    min-width: 0 !important;
    min-height: 0 !important;
  }
  /* 面包屑条吃掉动作行之外的剩余宽度；72px 地板保底约 4 个字，防长预设名把标题挤没。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleCluster"] > [class*="_crumbs"] {
    flex: 1 1 auto !important;
    width: auto !important;
    min-width: 72px !important;
    max-width: none !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    min-height: 0 !important;
    padding-right: 0 !important;
    overflow: visible !important;
    text-overflow: ellipsis;
    white-space: nowrap !important;
  }
  /* 标题本体：共用档（= 平板档）是 100px 横滑窗（pan-x 让浏览器先认领横滑，左缘抽屉手势不抢）；
     手机档改成省略号窗口，见下方手机档作用域。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_crumbs"] [class*="_crumbCurrent"] {
    flex: 0 1 auto !important;
    width: auto !important;
    min-width: 0 !important;
    max-width: 100px !important;
    overflow-x: auto !important;
    overflow-y: hidden !important;
    text-overflow: clip !important;
    white-space: nowrap !important;
    text-align: left !important;
    justify-content: flex-start !important;
    touch-action: pan-x !important;
    overscroll-behavior-x: contain !important;
    -webkit-overflow-scrolling: touch;
  }
  /* 子代理会话里父会话那一段同样是 <button>，不设窗口就会顶出去。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_crumbs"] [class*="_crumbSeg"] > button {
    flex: 0 1 auto !important;
    min-width: 0 !important;
    max-width: 80px !important;
    overflow-x: hidden !important;
    overflow-y: hidden !important;
    text-overflow: ellipsis !important;
    white-space: nowrap !important;
    text-align: left !important;
    touch-action: pan-x !important;
    overscroll-behavior-x: contain !important;
    -webkit-overflow-scrolling: touch;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_crumbs"] [class*="_crumbSeg"] {
    flex: 0 1 auto !important;
    min-width: 0 !important;
    justify-content: flex-start !important;
  }
  /* 动作行（断点 A，2026-09-19 用户拍板，全移动档无条件）：不参与收缩，chips 按自然宽渲染，
     收缩职责全数交给 crumbs 的窗口当避震器——内容是字体相对的、预算是固定像素的，按比例收缩时
     行内唯一无下限的模式 label 会被截成「创造…」（真机 vivo V2425A 360/dpr 3.5 读数证伪了按
     视口分档的首版）。chip 之间 4px（手机档 6px）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerActions"] {
    display: flex !important;
    align-items: center;
    box-sizing: border-box;
    flex: 0 0 auto !important;
    width: auto !important;
    min-width: 0;
    max-width: none !important;
    min-height: 36px !important;
    margin-left: auto !important;
    padding: 0 !important;
    border-top: 0 !important;
    justify-content: flex-end !important;
    gap: 4px !important;
    overflow-x: auto !important;
  }
  /* 模式 label（智能体预设 SVAs4q_label）：手机上它是唯一的模式切换入口，图标与文字都保住；
     38vw 从 320px 起保住整名，宽屏上仍先于标题省略。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_label"]:has(> svg) {
    order: 1;
    flex: 0 1 auto;
    min-width: 0;
    max-width: min(38vw, 220px);
    display: block;
    position: relative;
    box-sizing: border-box;
    padding-left: 18px;
    padding-right: 2px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_label"]:has(> svg) > svg {
    position: absolute !important;
    left: 0 !important;
    top: 50% !important;
    transform: translateY(-50%) !important;
  }
  /* 计数类状态 chip（子代理计数 / Agent Team）保住状态文字与命中区：钉住 + 封顶，标题省略、
     计数保字。真实谱系根是 class="<hash>_root "（尾随空格，宿主模板字面量所致），[class$=] 永不
     命中，只能子串匹配，并排除 switcher 根让它自己的标题能省略（pitfalls「header 拥挤」）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_root"]:not([class*="_switcherRoot"]):has(> button[class*="_trigger"]) {
    order: 2;
    max-width: min(40vw, 180px);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_root"]:not([class*="_switcherRoot"]):has(> button[class*="_trigger"]) > button {
    min-width: 0;
    max-width: 100%;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_root"]:not([class*="_switcherRoot"]):has(> button[class*="_trigger"]) > button > * {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_root"]:not([class*="_switcherRoot"]):has(> button[class*="_trigger"]) > button,
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_root"]:not([class*="_switcherRoot"]):has(> button[class*="_trigger"]) > button * {
    white-space: nowrap !important;
  }
  /* Agent Team chip（VoX2oq_root，data-team-action）：被上面的 pin 钉成不可缩时会把模式 chip
     压成「创造…」。让它先让：可缩 + 28px 下限（宿主 @container(width<=480px) 已藏掉标签，
     只剩 14px 图标 + 7px 内边距，与 toggle/files 同尺寸）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-team-action][class*="_root"] {
    flex: 0 1 auto !important;
    min-width: 28px !important;
  }
  /* View tabs（#41）：页签多于两颗时宿主的可缩按钮会塌成一字一行；改成横滚条——每个标签整字
     （flex-shrink:0 + nowrap）、pan-x 只让这条横滑、contain 防甩出、snap 对齐（pitfalls「tab strip」）。
     满宽 + border-box 让 8px 右内边距收在宽度之内（content-box 时右缘越出 header 8px）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [role="tablist"] {
    flex-wrap: nowrap;
    gap: 0 16px;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scroll-snap-type: x proximity;
    touch-action: pan-x;
    box-sizing: border-box !important;
    width: 100% !important;
    margin-top: 4px !important;
    padding-right: 8px !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [role="tablist"] > button {
    flex-shrink: 0;
    white-space: nowrap;
    scroll-snap-align: start;
    --dsh-tab-hit-inline: 0px;
    margin-top: 0 !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    padding: 6px 0 !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [role="tablist"] > button::after,
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [role="tab"]::after {
    bottom: 0 !important;
  }
  /* 行高地板（2026-09-14 / 09-23）：宿主手机版 rows 被空座位与 tab 地板顶成 44/44。
     标题行地板 36（文字中心要与 top:6 的圆形按钮对齐），页签行 32（手机档 28、横屏矮带 24）。
     :has(> *) 不带会话顶栏锚：它同时命中提问卡的 header，保持原状。 */
  [data-mobile-nav="frame"] [data-phase] header:has(> *) {
    min-height: 0 !important;
    grid-template-rows: minmax(36px, auto) minmax(32px, auto) !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [role="tab"] {
    min-height: 32px !important;
  }
  /* 子代理谱系 chip 的几何规则已随 0.2.3 代际收窄整块删除（2026-12-02）。
     它们原本锚宿主哈希类 [class*="ZKlsPq_root"]，而该前缀在 0.2.3 全部宿主包里 0 命中
     ——规则从未生效。checker 的 DOM 实测（§2.1）证明这一点：真实 chip 是
     [97.6, 1, 103.8x26]，高 26px、y=1、在 crumbs 里自然流，与规则声明的 21px 高 /
     position:absolute; right:8px; top:48px 完全不符。
     **不能把锚换成活标记（如 data-subagent-action）来"救活"它们**：chip 一旦被拽成
     right:8px / top:48px 的绝对定位，就会与页签行右缘的「更多视图」⋯（实测 22x19）
     横向 + 纵向双重重叠 —— 正是 #281 的原症状，而当年专门加来让位的
     lineage-chip-views-more-yield 也已随计数变体一起消失。
     要重新给这颗 chip 定几何属新的行为单：先出与 ⋯ 的让位方案（或确认 #281 已在
     当前宿主布局下不复现），再改，不能只换锚。 */
  /* 头部里任何滚动条在手机上都不要（真机：标题下面多一条灰色滑条）；本机 WebView 不认
     scrollbar-width，只有 ::-webkit-scrollbar 生效，两条并用。滑动能力保留。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]),
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) * {
    scrollbar-width: none !important;
    -ms-overflow-style: none !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"])::-webkit-scrollbar,
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) *::-webkit-scrollbar {
    display: none !important;
    width: 0 !important;
    height: 0 !important;
  }
  /* switcher 变体（谱系根同时带 _switcherRoot）：根帽 min(46vw,180px) + overflow 收口 +
     trigger max-width:100%，让宿主自带的标题省略号链在根内收口（宿主 trigger 上限 244px 大于根帽）。 */
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_switcherRoot"] {
    max-width: min(46vw, 180px) !important;
    overflow: hidden !important;
  }
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_switcherRoot"] > button {
    max-width: 100% !important;
    min-width: 0 !important;
  }
  /* ---------- 手机档专属（≤767px + coarse）----------
     数值照 360×754 真机量的；768–1023 的平板档保持上游手机 UI 的排布，不套这台手机的魔数。
     同选择器、书写在后 ⇒ 覆盖上面的共用档。html body / html 前缀是为了压过 DSHA App 注入表
     （它把行高、页签内边距钉成固定值，见 pitfalls「header 行高与弹层」），不是风格。 */
  @media (max-width: 767px) and (pointer: coarse) {
    /* 「标题↔对话」间距的唯一有效旋钮是 header 的 row-gap：两行网格回到内容高（App 注入表
       原本钉死 40px + 36px），row-gap 3.5px 是店主定稿值（2026-10-20）。 */
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) {
      grid-template-rows: auto auto !important;
      row-gap: 3.5px !important;
    }
    /* 标题行回到内容高（auto + min-height:0，不写死 36：将来出现更高的东西也不会被裁）。 */
    html [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleRow"] {
      height: auto !important;
      min-height: 0 !important;
    }
    /* 标题簇：右侧预留 46 → 34（2026-10-12/13「46→40→36→32→26→34」串的终值，与 files 座位
       36→30、右移 4px 配对），簇内间隙 4 → 6。 */
    /* 标题行按内容高（2026-11-05 真机量：标题字上方空 14px，其中约 6px 是簇 min-height:40 与
       动作行 min-height:36 两道地板垫出来的）：手机档清零两道地板，行高回到行内最高控件（面包屑 /
       chip 触发器的 28px），标题与页签整体上移。两角按钮随行居中（共用档 top:auto），不用跟着改数。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleCluster"] {
      margin-right: 34px !important;
      gap: 0 6px !important;
      min-height: 0 !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleCluster"] > [class*="_headerActions"] {
      min-height: 0 !important;
    }
    /* 0.2.2（1f8089c）：toggle/files 落在 titleCluster 里的 headerActions，而簇是 overflow:auto
       的横滚容器——以 header 为包含块的两颗绝对定位按钮仍被它裁掉（真机：左侧 ☰ 只剩右缘一条，
       右侧文件夹整个不见）。簇本身不再裁剪，溢出守卫交给 crumbs 的窗口。 */
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_titleCluster"] {
      overflow: visible !important;
    }
    /* 标题本体：可扩展 + 省略号（2026-10-12 用户规格）；横滑认领随之撤掉。pan-y pinch-zoom 与
       全库 touch-action 同形（tests/ios-zoom-guard.test.ts 要求非 pan-x 值含 pinch-zoom）。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_crumbs"] [class*="_crumbCurrent"] {
      max-width: 100% !important;
      overflow-x: hidden !important;
      text-overflow: ellipsis !important;
      touch-action: pan-y pinch-zoom !important;
    }
    /* 动作行 chip 之间 4 → 6（2026-10-12 用户要求）。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerActions"] {
      gap: 6px !important;
    }
    /* DSH Tavern 手机顶栏：开启舞台 / BGM 或存在自定义入口时，收紧行内间隙、允许标题在拥挤时退让至 40px，
       并让 _headerActions 在空间不足时按 safe flex-end 收缩横滑，防止右端按钮（如全屏按钮）从
       overflow:visible 的 _titleCluster 溢出并与 _headerUtilities（⋯ / BGM / 舞台）重叠。 */
    body.dsh-tavern-shell-active [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has(.dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) [class*="_titleRow"] {
      gap: 2px !important;
    }
    body.dsh-tavern-shell-active [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has(.dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) [class*="_titleCluster"] {
      gap: 0 4px !important;
    }
    body.dsh-tavern-shell-active [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has(.dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) [class*="_titleCluster"] > [class*="_crumbs"] {
      flex: 1 1 0% !important;
      min-width: 40px !important;
    }
    body.dsh-tavern-shell-active [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has(.dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) [class*="_titleCluster"] > [class*="_headerActions"] {
      flex: 0 1 auto !important;
      min-width: 0 !important;
      gap: 2px !important;
      justify-content: safe flex-end !important;
      overflow-x: auto !important;
      touch-action: pan-x !important;
    }
    /* files：座位 36 → 30、右缘 8 → 4（2026-10-12 用户规格）；纵向随动作行居中（见共用档）。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-mobile-nav="files"] {
      right: 4px !important;
      width: 30px !important;
      height: 30px !important;
      flex: 0 0 30px !important;
    }
    /* Session panel 托盘的 files 预留跟着座位一起缩：46 → 34（与上面簇的 34/30 配对），
       右缘 8 → 4 的位移由 files 自己的右缘吸收。托盘缺席时本表不生效（见共用档那块）。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerUtilities"]:has([data-session-panel-toggle], .dsh-tavern-header-items, .fork-gal-toggle, .fork-bgm-chip, .dsh-card-stage-toggle) {
      margin-right: 34px !important;
    }
    /* 预设 chip 的不可见胶囊 + 长名字防护（2026-10-12 用户规格）。 */
    /* @patch
       id: preset-invisible-capsule
       for: 宿主 SVAs4q_label 智能体预设 chip 的外包裹层
       why: 该 chip 的图标是 position:absolute 贴左缘，给本体加内边距会让文字与图标叠上；只能加一层绝对定位外壳
       until: 宿主给预设 chip 自身加上左右内边距（本外壳与 margin 一并删）
       test: tests/a2-header-gating.test.ts
    */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="SVAs4q_label"] {
      position: relative !important;
      margin-right: 2px !important;
      flex: 0 1 auto !important;
      min-width: 0 !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      border-radius: 999px !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="SVAs4q_label"]::before {
      content: '' !important;
      position: absolute !important;
      inset: -1px -5px !important;
      border-radius: 999px !important;
      background: transparent !important;
      pointer-events: none !important;
    }
    /* 团队 chip：左内边距 7 → 2（预设↔团队间距 11 → 4），图标在「标准模式」与 files 之间
       绘制层右移 3px 居中（宿主 .VoX2oq_root 本来就是 position:relative，布局不变）。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-team-action][class*="_root"] > button,
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="VoX2oq_trigger"] {
      padding-left: 2px !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-team-action][class*="_root"] {
      left: 3px !important;
    }
    /* 后台任务 chip（dsh-client-ui-jobs）：只留状态圆点 + 折叠箭头，排在团队 chip 右边。锚用
       「trigger 直接挂 _count」的形状——0.2.1 起包裹 div 无类名；槽位是 display:contents，
       故不写直接子组合符。 */
    /* @patch
       id: header-job-chip-collapse
       for: dsh-client-ui-jobs 的后台任务 chip（0.2.1 起包裹 div 无类名）
       why: chip 由宿主作为 header.actions 槽的贡献节点渲染，类名与结构归宿主所有，
            插件只能在样式层收窄可见内容与序位
       until: 宿主给该 chip 稳定的数据标记，或在手机档自带折叠形态
       test: tests/a2-header-gating.test.ts
    */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerActions"] div:has(> button[class*="_trigger"] > [class*="_count"]) {
      order: 9 !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_headerActions"] button[class*="_trigger"] > [class*="_count"] {
      display: none !important;
    }
    /* 页签行：容器（div.tabs，外面套着 display:contents 的槽包装，必须写后代）去掉宿主 margin-top
       10px、左缩进对齐 toggle；tablist 按内容撑高、取消上提、不裁剪（1f8089c：「21px 固定行高 +
       -8px 上提」把页签文字顶出 header 底边、第一颗页签被裁成只剩「话」）；按钮 6 / 3 内边距
       贴近分隔线（2026-10-20 店主定稿）。0.2.2 的 wSkVaW_tab 用 --dsh-tab-hit-inline（10px）
       同时算左右负外边距、内边距与下划线内缩；本档把内边距清成 0 后负外边距还在，两颗页签各
       吃进 20px、16px 间隙被抵成 -4px（真机 2026-11-05「对话轨迹」叠字），所以变量一并归零。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_tabs"] {
      padding-left: 8px !important;
      margin-top: 0 !important;
      margin-bottom: 0 !important;
    }
    /* 页签行恒单行：tablist 开启 overflow-x: auto 支持多标签横向滑动（按 CSS 规范会同步把
       overflow-y 推导为 auto）。宿主 .wSkVaW_tab 默认带 margin-top: -10px 且 ::after 为 bottom: -1px，
       在纵向裁剪盒里会把 tablist 压成 16px 并从顶部削掉「对话/轨迹/画廊」字头。此处必须同时清零
       margin-top 并将下划线收进 bottom: 0，让按钮与文字完整落在 tablist 盒内且贴齐底边线。 */
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="_tabs"] {
      overflow: visible !important;
      flex-wrap: nowrap !important;
      align-items: center !important;
    }
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-conversation-tabs][role="tablist"] {
      height: auto !important;
      min-height: 0 !important;
      margin-top: 0 !important;
      overflow-x: auto !important;
      align-items: flex-end !important;
      flex: 0 1 auto !important;
      min-width: 0 !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [class*="viewsMoreAnchor"] {
      flex: 0 0 auto !important;
    }
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-conversation-tabs][role="tablist"] > button[role="tab"],
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-conversation-tabs] > button[class*="_tab"]:not([class*="_tabs"]) {
      --dsh-tab-hit-inline: 0px;
      margin-top: 0 !important;
      margin-left: 0 !important;
      margin-right: 0 !important;
      padding: 4px 0 6px !important;
      align-self: flex-end !important;
    }
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-conversation-tabs][role="tablist"] > button[role="tab"]::after,
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-conversation-tabs] > button[class*="_tab"]:not([class*="_tabs"])::after {
      bottom: 0 !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has(> *) {
      grid-template-rows: minmax(36px, auto) minmax(28px, auto) !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [role="tab"] {
      min-height: 28px !important;
    }
  }
  /* 横屏短高度（旋转后的手机 / 横置的小平板，2026-10-29 812×375 实测 header 87 → 80）：只按形状
     收紧页签行地板 32 → 24，不按宽度分档；须写在手机档之后，740 宽横屏两档同时命中时取 24。 */
  @media (max-height: 480px) and (orientation: landscape) {
    [data-mobile-nav="frame"] [data-phase] header:has(> *) {
      grid-template-rows: minmax(36px, auto) minmax(24px, auto) !important;
    }
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [role="tab"] {
      min-height: 24px !important;
    }
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-conversation-tabs][role="tablist"] > button[role="tab"],
    html body [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) [data-conversation-tabs] > button[class*="_tab"]:not([class*="_tabs"]) {
      padding: 3px 0 5px !important;
    }
  }
  /* 320px 级屏幕的最后手段：标题与两颗状态 chip 放不下模式文字，模式 chip 整颗让出。 */
  @media (max-width: 359px) {
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has([class*="_crumbs"] [class*="_root"]):has([class*="_headerActions"] [class*="_root"]) [class*="_label"]:has(> svg) {
      display: none !important;
    }
  }
  /* ---------- 键盘压矮的横屏：composer 座位必须压在顶栏之上（issue #245）----------
     报障（owner，2026-10-25）：「当输入时屏幕变为横屏时，输入框可能会错位甚至
     消失,目前只能进行刷新」。机理不是某个视口变量写错，是**两块盒子的几何打架**：
       · 宿主座位「_composerSeat」是纯 CSS 的 position:sticky; bottom:0 —— 0.2.1-rc.3
         的对话包里它只出现在样式表、类名表与 JSX，没有任何 JS 读它的 rect，也没有
         100dvh，所以座位的顶边永远 = 可见带底 − 座位高；
       · 上面那条顶栏规则把顶栏抬到消息流之上（z-index:10 + 不透明底），而
         scrollBody 的负 margin 抬升又让座位的盒区一直延伸到 y=0，于是座位与顶栏
         在没有足够高度时必然重叠。
     竖屏键盘弹起仍有 400+px，座位够不到顶栏；横屏（本机 792×360）键盘不收，布局
     视口只剩 ~110-160px，而顶栏 67-77px + 座位 70-102px 已经超过可见带 —— 座位的
     上半截（就是 Lexical 编辑行）落进顶栏的盒子里，被不透明顶栏整块盖住：用户看到
     「输入框消失、只剩发送行」；只重叠一部分时就是「错位」。sticky 滚不开，刷新会
     收起键盘，所以看起来「只能刷新」。
     标记由 effects/composer-clearance.ts 按实测几何开关（不用媒体查询：顶栏高、
     座位高、可见带三个量都随设备、输入法与草稿长度变），这里只做两件事：
     ① 让座位压过顶栏（31 > 10）——用户正在打字的表面绝不许被盖住；
     ② 横屏矮带里座位本来就放不下，先让掉次要行（dock 行：上下文圈/统计胶囊），
        把高度还给编辑行，顺带把顶栏的标题行与抽屉入口露出来。
     dock 锚稳定的 data-composer-dock（0.2.1 起的 InputBar 行标记；0.1.x/0.2.0 的 data-composer-stats
     在 0.2.2 宿主包里已无输出，那一臂于 2026-11-05 随低代际清理删除）。 */
  /* @patch
     id: composer-seat-above-header
     for: dsh-client-ui-conversation 0.2.1 的 composer 座位（[class*="_composerSeat"]，position:sticky; bottom:0）+ 本插件顶栏规则（header.wSkVaW_header 的 z-index:10 与不透明底）
     why: 宿主没把「座位 vs 顶栏」的层叠关系暴露成槽位或变量，而插件又必须让顶栏盖住消息流（否则消息从标题行底下透出），键盘压矮的横屏里只能由插件给座位让位；触发条件是实测几何，CSS 媒体查询写不出设备无关的阈值，故层叠覆盖只在本效果置标记时生效
     until: 宿主把 composer 做成独立浮层（座位自带高于顶栏的层叠层）或提供座位/顶栏之间的层叠契约 —— 届时整块删除
     test: tests/composer-clearance.test.ts
  */
  [data-mobile-nav="frame"][data-mobile-nav-composer-tight] [class*="_composerSeat"] {
    z-index: 31 !important;
  }
  /* 只在横屏让出次要行。竖屏里座位本来就放得下，让掉它只会让 composer 变矮 30px——
     2026-10-30 真机逐帧（402x684 竖屏）：tight=T 时 seatH=76、tight=- 时 seatH=106，
     42 帧对 65 帧，正好是统计行那一行的高度；店主的「输入框缩下去」就是这个。
     z-index 那条不受影响：竖屏里它只负责让座位压过顶栏。 */
  @media (orientation: landscape) {
    [data-mobile-nav="frame"][data-mobile-nav-composer-tight] [class*="_composerSeat"] [data-composer-dock] {
      display: none !important;
    }
  }
  /* stats 行左端「N 轮」被裁且不可达（用户真机两帧 + headless 390 复现）：
     宿主 bOPqQW_root 是 justify-content:center 的横向滚动容器，内容溢出
     49px（scrollWidth 333 / clientWidth 284）时两侧对称各裁 ~50px——右侧
     scrollLeft 最大 49 可达，左侧起点 x=-34 是负坐标、scrollLeft 恒 ≥0
     永不可达，center+overflow 经典陷阱。改 flex-start 后溢出全落在右侧，
     滑动全程可达；取舍：内容放得下时行内从宿主的居中变左对齐（视觉差异
     仅空隙分布），功能缺陷（指标永久丢一段）优先。特异性 (0,3,0) 带
     !important 胜宿主 (0,1,0) 普通声明，与书写顺序无关；data-mobile-nav=
     "stats" 是 stats-line 效果打的稳定标记，无哈希、跨宿主代际可用。
     本条置于 ①嵌套块外：裁切陷阱与断点 A 的档位无关，全移动宽度生效。 */
  [data-mobile-nav="frame"] [data-phase] [data-mobile-nav="stats"] {
    justify-content: flex-start !important;
    /* 指标行的空隙在手机上偏松（2026-10-07 店主截图：「距离缩一点，更紧致一点」）。
       宿主 dsh-client-ui-chat 的 StatsPills 叠了三层：root 的 12px 列间距 +
       sep 的 6px 两侧 margin + pill 的 8px 内边距 ⇒ 390px 实测两个指标之间的
       视觉空隙 ~28px。手机档收成 gap 6 / sep 2 / pill 6：同组内 ~14px、组间
       6px，仍然留得住「·」的读法，pill 的垂直尺寸没动（触控高度由宿主
       line-height 决定）。类名前缀 bOPqQW_ 会随宿主换代，故用子串锚并整条
       限定在本插件自己的 stats 标记内：换代只会让规则惰性化，不会误伤别处。 */
    gap: 6px !important;
  }
  [data-mobile-nav="frame"] [data-phase] [data-mobile-nav="stats"] [class*="_sep"] {
    margin: 0 2px !important;
  }
  [data-mobile-nav="frame"] [data-phase] [data-mobile-nav="stats"] [class*="_pill"] {
    padding-left: 6px !important;
    padding-right: 6px !important;
  }
  /* 2026-11-03 统计行收拾（店主截图二轮）：图标与组间距保持原样；环未被折进输入行时
     （stats-line 没认出它，环仍是 [data-composer-dock] 里 ContextMeter 那个兄弟，进度圆带
     stroke-dasharray）——只留环、隐掉「21%」，贴行尾右缘（去掉宿主 8px 内边距），与统计
     之间只留 4px，腾出的宽度给统计条（缓存命中不再被截成「缓…」）。锚稳定属性，不依赖
     stats 标记；已折叠的环带 data-mobile-nav，本条不碰。 */
  /* 三轮（店主截图：两组之间 ~26px，组内「·」只有 ~4px，环 ~12px，疏密不一）：
     组间距原是 stats gap 6 + 锚 margin 3 + 两侧药丸内边距 6+6 叠出来的，这里把药丸
     朝向组间的那侧内边距与锚 margin 清零，组间只由 stats 的 gap 决定（12px）；环与
     统计之间由 dock gap 决定（8px）。首组左内边距保留，行首对齐不变。 */
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock]:has([data-composer-stat]) {
    gap: 8px !important;
  }
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] > [data-mobile-nav="stats"] {
    flex: 1 1 auto !important;
    width: auto !important;
    gap: 12px !important;
  }
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] [data-composer-stat] {
    margin: 0 !important;
  }
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] [data-composer-stat] [class*="_pill"] {
    padding-right: 0 !important;
  }
  /* 四轮（店主截图：行首留白 ~11px、行尾环外 ~7px，左宽右窄）：首组药丸左内边距
     6px 也清零，两侧都只剩容器自身的边距。 */
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] [data-composer-stat] [class*="_pill"] {
    padding-left: 0 !important;
  }
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] > :not([data-mobile-nav]):not(:has([data-composer-stat])):has(circle[stroke-dasharray]) {
    flex: 0 0 auto !important;
    margin-left: auto !important;
  }
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] > :not([data-mobile-nav]):not(:has([data-composer-stat])):has(circle[stroke-dasharray]) button {
    padding: 0 !important;
    gap: 0 !important;
    position: relative !important;
  }
  /* 命中区（店主：触控范围大一点点）：画出来的环不变，透明 ::after 外扩成 26×38；
     横向 6px 小于 dock gap 8px，不会盖到「缓存命中」那颗药丸。 */
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] > :not([data-mobile-nav]):not(:has([data-composer-stat])):has(circle[stroke-dasharray]) button::after {
    content: "";
    position: absolute;
    inset: -8px -6px;
  }
  [data-mobile-nav="frame"] [data-phase] [data-composer-dock] > :not([data-mobile-nav]):not(:has([data-composer-stat])):has(circle[stroke-dasharray]) button > span {
    display: none !important;
  }
  /* composer 模型选择 chip（dsh-client-ui-model-selection，样式哈希
     _7KE1Ra_）。2026-09-23 改档：真·手机档一律**只留图标**
     （IconDataOutlineRegular），模型名与 effort 不再常驻 —— 官方新加的语音
     按钮吃掉宽度后「图标+名字」把动作行挤爆；点图标打开菜单后再选模型。

     上游 0.1.7 已把这个能力做成契约：conversation 的 observeControlRow()
     实测 row 装不下时才打 data-model-compact，其 CSS
     「.uV2eYG_row[data-model-compact]」向下传
       --dsh-composer-model-text-display: none;
       --dsh-composer-model-icon-display: block;
     由 model-selection 消费：triggerIcon display:var(…icon…,none)、
     triggerLabel/triggerEffort display:var(…text…,block)。
     **旧规则 [class*="_7KE1Ra_triggerLabel"]{display:inline !important}
     正是把它顶掉的那一条** —— 图标被 compact 显形、名字又被我们拉回来，
     所以现场是"图标和名字同时出现"，也就是"上游代码里有、却不生效"。
     这里删掉它，并在 ≤767px 直接钉住这两个变量，不去赌宿主的实测结果
     （否则一旦某项变窄让 row 装得下，文字又会长回来，来回抖）。

     _7KE1Ra_ 是本代 model-selection 的样式哈希，包不在则整条死规则，无需
     另加代际门；必须带哈希前缀，裸 [class*=_triggerLabel] 会误伤
     permission-presets / settings-general 的同名片段。 */
  @media (max-width: 767px) {
    [data-mobile-nav="frame"] [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) {
      --dsh-composer-model-text-display: none;
      --dsh-composer-model-icon-display: block;
    }
    /* 图标化后（上方变量钉死为 icon-only）宿主那套 padding:0 4px 0 8px 纯属
       浪费（左 8px 是给文字留的）。2026-09-23 店主第二轮："范围有点大、
       ⌄ 离图标远" ⇒ padding 归零、gap 归零，匣子只剩「图标 + ⌄」本身
       （实测墨迹间距 10px → ~4px，匣宽 46 → ~32px）。issue #101 对账：原与
       max-width 同块、无档位限定，768–1023 平板档文字在场时也被归零，chip
       内部「图标|模型名|effort|⌄」贴死 —— 2026-09-24 挪进本 ≤767 专档。 */
    [data-mobile-nav="frame"] [data-phase] [class*="_7KE1Ra_trigger"] {
      padding: 0 !important;
      gap: 0 !important;
    }
    /* ⌄ 的 svg 自身带内边距（墨迹比 viewBox 窄），再拉近 2px。gap 归零后两个
       svg 的内边距会让墨迹直接贴住（实测墨迹连成一段），这里不再加负 margin，
       留 ~2px 呼吸 —— 间距从 10px 收到 2px。 */
    [data-mobile-nav="frame"] [data-phase] [class*="_7KE1Ra_chevron"] {
      margin-left: 0 !important;
    }
  }
  /* 模型 chip 宽度预算（只对仍显示文字的 768–1023 平板档有意义）：宿主
     trigger 的 max-width min(360px,45cqw) 在窄容器下只给
     label+icon+effort+chevron 留 ~160px，模型名会省略成「GLM-5.3-Fla…」
     （headless 字体窄恰好放得下，同一盲区）。放宽到 60cqw，effort 有宿主
     自带 flex-shrink:1000 先让位。手机档文字已隐藏，这条不参与。特异性
     (0,3,0)+!important 胜宿主 (0,1,0) 普通声明；60 数值可调。 */
  [data-mobile-nav="frame"] [data-phase] [class*="_7KE1Ra_trigger"] {
    max-width: min(360px, 60cqw) !important;
    /* issue #101 对账：padding/gap 归零与 chevron margin-left:0 已分档至上方
       ≤767 专档（那是「图标化后」的前提）；768–1023 文字显示档保留宿主
       padding 0 4px 0 8px 与宿主 gap，⌄ 回宿主 margin。 */
  }
  /* --- Settings dialog on mobile ---
     Desktop: 800px two-column flex (188px nav + content). Mobile: a
     near-full-width sheet — nav tabs wrap into rows on top, option rows
     stay horizontal (title+description left, control right). Structural
     selectors are scoped to the unique aria-modal dialog; every
     settings-specific rule is gated with
     :has(> :first-child > :last-child > button) — the settings nav tab
     list holds <button> tabs, so the transient export dialog (the same
     primitives Modal, header(title+close)+description+body) keeps its
     official centered card layout. Requires :has() support
     (Chromium 105+, 2022).

     The directory picker (dsh-client-ui-directory-picker-browse) must be
     excluded too: its footer bar holds <button> children AND its breadcrumb
     trail (role="navigation") — which the role gate relies on to exclude
     it — is REPLACED by the path input in edit mode (pencil button), so
     without the ZuhsRW exclusion clicking the pencil would suddenly match
     this sheet rule: the dialog jumps to the top of the screen, the header
     (with the path input) is hidden by the > :first-child > :first-child
     display:none rule below, and the user can no longer type a path
     (issue #12, 2026-08-16). The picker family keeps the official layout
     on mobile in every mode.

     The keyboard-shortcut modal (dsh-client-ui-shortcuts, the same
     primitives Modal → data-shortcut-modal="shortcuts") needs the same
     exclusion for the same class of reason: its first child is the
     CONTENT column (nhfO0a_contents = header + search row + list +
     footer), not a nav row, and its footer holds <button> children, so
     the family predicate matched it and the sheet rules transposed the
     whole dialog — measured 2026-09-25 at 390px: the
     > :first-child { flex-direction: row } rule laid search row / list /
     footer SIDE BY SIDE (x=20 / 118 / 278, list 1296px tall, spilling
     far outside the sheet), and > :first-child > :first-child
     { display: none } swallowed the 「快捷键」 title together with its
     close button (owner report). The host tags every modal of this
     family: data-shortcut-modal="settings" on the settings sheet,
     "shortcuts" on this one — gating on that attribute (not on a hashed
     class) keeps the official centered card, the same treatment the
     export dialog gets.

     The gate is the host's own contract first, shape second (2026-10-30,
     owner report 「手机上经常不显示输入框」): a pure shape guess used to
     claim ANY aria-modal whose last child holds a button, and a third-party
     consent dialog matched it exactly — measured at 412px, its mask was
     forced to position:absolute / width:100vw-16 at z-index 10100 (a
     full-screen cover) and its panel to flex-direction:row, rendering the
     notice as six 30-130px columns of 7-glyph lines. The dialog then cannot
     be dismissed, so the composer underneath stays invisible for the whole
     session. Fix: gate on 「data-shortcut-modal="settings"」 — the attribute
     the host itself stamps on SettingsRoot (verified in
     dsh-client-ui-settings-general 0.2.0-rc.2 / 0.2.1-rc.2) — and keep one
     shape arm only for the 0.1.7 line, which does not tag its panel. That
     arm requires TWO adjacent buttons in the panel's last child (the
     settings nav list is a row of tab buttons), which a consent dialog's
     single confirm button never satisfies. No third-party class name is
     named anywhere in this block. */
  /* 卡片形态只给平板档（768–1023）：手机档（≤767）回到宿主官方全屏，见下方「手机档设置全屏」。 */
  @media (min-width: 768px) {
    [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) {
      position: absolute !important;
      left: 8px !important;
      /* Fixed top (no translateY): a transform on the panel combined with the
         panel overflowing the max-content drawer shifts the fixed overlay's
         coordinate frame, dragging the whole sidebar content off-screen. The
         safe-area inset keeps the sheet below the status bar / notch. */
      top: calc(var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) + 12px) !important;
      width: calc(100vw - 16px);
      max-width: calc(100vw - 16px);
      /* Height follows the content (no dead space under a short page); it
         caps at the KEYBOARD-LESS viewport height minus 24 (less the safe-area
         top) and the options area scrolls only then. STABLE_VIEWPORT_VAR, not
         100dvh: measured 2026-09-25 on Android 16 WebView (adjustResize), the
         soft keyboard takes the layout viewport 754 -> 471 and vh / svh / lvh /
         dvh all follow it, so a dvh-sized sheet collapses a step the moment the
         shortcut modal's search field raises the keyboard — the reporter's
         「又闪一下」. The variable never moves for the keyboard, so the sheet
         keeps its size and the keyboard covers its lower half instead. */
      height: auto;
      max-height: min(800px, calc(100vh - 24px - var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px))));
      max-height: min(800px, calc(var(--dsh-web-mobile-vh, 100dvh) - 24px - var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px))));
      /* No max-height transition (2026-12): max-height is a layout property, so
         the old .2s tween re-laid-out the whole card on every frame. The height
         now lands on its final value and the sheet-in animation carries the
         entrance instead. */
      flex-direction: column !important;
      border-radius: 14px !important;
      animation: dsh-web-mobile-sheet-in var(--dsh-ui-motion-dur-fast) var(--dsh-ui-motion-ease-decel);
    }
  }
  /* --- 手机档设置全屏（≤767 + coarse，2026-11-05 owner 真机反馈「像另一个界面、不好看」）---
     宿主 dsh-client-ui-settings-general（css$7）在 (width<=767px) 下自带全屏形态：overlay
     position:absolute + height:100%、panel width/height 100% + radius 0、navList 横滚。上面的
     内缩卡片（left 8 / radius 14 / height auto + 灰遮罩露出下半屏）已门控到 min-width:768，
     手机档不再改形态，这里只补宿主没有的修补：
     ① max-width 撤顶：上方「导出弹层」那条 calc(100vw - 32px) 封顶与宿主全屏规则同特异性
        (0,3,1)、书写在后，会把全屏面板右侧收窄 32px；
     ② 顶部安全区：overlay 从 y=0 起铺，刘海 / 状态栏下的标题与 ✕ 需要让位（border-box，
        不撑高 100%）；
     ③ 关闭键热区：与平板档共用，见下方「打开配置文件」隐藏条之后的热区规则；
     ④ 页签条细滚动条：宿主把横滚条的滚动条整个藏掉（display:none），手机上没有「还能往右滑」
        的提示；恢复成 2px 细条（与平板档同一套颜色）。
     配置文件按钮（settings.action 槽）在整个移动档隐藏，见下方同名规则。
     入场动画：面板**本体**与遮罩都不动（本体全屏，translateY 会在底边露出底层内容、读起来
     像整页跳动；遮罩淡入在 #124 里被证实会把还开着的抽屉叠印出来）。2026-12 起只给面板
     内部内容加一次 8px 的上移淡入（dsh-web-mobile-content-rise）：不动边缘、不碰遮罩，
     两处既有约束都不触发，瞬时出现时的「像另一个界面」由内容层自己长出来化解。
     选择器只锚宿主自己的 data-shortcut-modal="settings"，不动上面那条 :is() 的形状。 */
  @media (max-width: 767px) and (pointer: coarse) {
    [aria-modal="true"][data-shortcut-modal="settings"] > * {
      animation: dsh-web-mobile-content-rise var(--dsh-ui-motion-dur-fast) var(--dsh-ui-motion-ease-decel) backwards;
    }
    [aria-modal="true"][data-shortcut-modal="settings"] {
      max-width: none !important;
      box-sizing: border-box !important;
      padding-top: var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) !important;
      padding-bottom: var(--dsha-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) !important;
    }
    [aria-modal="true"][data-shortcut-modal="settings"] [class*="_navList"] {
      scrollbar-width: thin !important;
      -webkit-overflow-scrolling: touch;
    }
    [aria-modal="true"][data-shortcut-modal="settings"] [class*="_navList"]::-webkit-scrollbar {
      display: block !important;
      height: 2px !important;
    }
    [aria-modal="true"][data-shortcut-modal="settings"] [class*="_navList"]::-webkit-scrollbar-thumb {
      background: var(--dsw-alias-border-l2, rgba(0, 0, 0, .22)) !important;
      border-radius: 1px !important;
    }
    [aria-modal="true"][data-shortcut-modal="settings"] [class*="_navList"]::-webkit-scrollbar-track {
      background: transparent !important;
    }
  }
  /* The settings sheet's dimmed mask fades in with the panel: the mask is the
     overlay's first child, so it is reached as a direct child of the overlay
     that holds the settings panel. The panel is identified by its stable
     data-shortcut-modal="settings" marker (host value; the shortcut editor uses
     "shortcut-edit" instead, so this cannot reach that family) plus
     role/aria-modal. Keep the outer :has() ATTRIBUTE-ONLY: an earlier form
     tested the panel's shape by nesting a :has() inside this one, which is an
     invalid selector — Chromium dropped the entire rule without a word and the
     fade never ran once (issue: settings mask, found 2026-09-27 and 2026-10-10).
     scripts/css-structure-check.mjs now fails the build on nested :has(). */
  :has(> [aria-modal="true"][data-shortcut-modal="settings"]) > [class*="_mask"] {
    animation: dsh-web-mobile-fade var(--dsh-ui-motion-dur-fast) var(--dsh-ui-motion-ease-decel);
  }
  @media (prefers-reduced-motion: reduce) {
    [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]),
    :has(> [aria-modal="true"][data-shortcut-modal="settings"]) > [class*="_mask"] {
      animation: none !important;
    }
  }
  :root[data-dsh-motion="reduced"] [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]),
:root[data-dsh-motion="reduced"] :has(> [aria-modal="true"][data-shortcut-modal="settings"]) > [class*="_mask"] {
      animation: none;
    }

  /* The export dialog (not the settings sheet) must never overflow the
     viewport: the official centered card can be wider than 390px. */
  [aria-modal="true"]:not(:has(> :first-child > :last-child > button)) {
    max-width: calc(100vw - 32px);
  }
  /* Image lightbox (dsh-client-ui-primitives ImageLightbox; body-portal
     div[role=dialog][aria-modal=true] whose stage holds the image and the
     close button). The export rule directly above only excludes dialogs whose
     stage's LAST child contains a button; in this lightbox the stage's last
     child IS the close button (its own child is the icon svg), so the
     :not(:has(...)) predicate is true and the 100vw - 32px cap hits the
     backdrop: on a 390 viewport the mask covers [0,358] and the right 32px is
     neither painted nor hit-testable. The misc.css 720px centered tablet rule
     hits it the same way. This positive override restores the full-bleed
     backdrop without editing either of them: the leading div buys the extra
     specificity point, and that point is load-bearing on the tablet branch —
     misc.css.ts is concatenated AFTER layout.css.ts, so an equal-specificity
     override would lose to the 720px centered tablet rule (0,3,1 vs 0,3,1)
     and leave the 768-1023 lightbox inset on both sides.
     The :has() arm stays SINGLE-level: a nested :has() is an invalid selector
     and Chromium would drop the whole rule silently (see the settings mask
     episode in docs/maintenance/pitfalls.md).
     touch-action:none keeps the page-level pinch/pan out of this layer (the
     root rule's pan-y pinch-zoom stays untouched for every other surface);
     tests/ios-zoom-guard.test.ts pins this deliberate none and
     effects/image-lightbox-zoom.ts attaches its gesture listeners to this
     dialog node only, never to document. */
  /* @patch
     id: image-lightbox-fullbleed
     for: dsh-client-ui-primitives ImageLightbox（role=dialog + aria-modal=true，stage 末孩子是关闭按钮）
     why: 宿主遮罩自身是 fixed inset:0，却被上方「非设置形状弹层」的 max-width 收窄规则与 misc.css 平板档 720px 居中规则命中，右侧漏画且不拦点击
     until: 宿主给灯箱提供独立的 data-* 标记或自带移动端铺满形态，届时删本块
     test: tests/css-rules.test.ts
  */
  div[role="dialog"][aria-modal="true"]:has(> :first-child > img) {
    left: 0 !important;
    right: 0 !important;
    width: auto !important;
    max-width: none !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    touch-action: none !important;
  }
  @media (min-width: 768px) {
    /* Nav bar: hide the "Settings" caption (redundant on a full-width sheet)
       and wrap the tab list so every tab is visible — a horizontal scroll cut
       the last tab ("Plugins") off with no affordance to scroll. */
    [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child {
      width: 100%;
      flex-direction: row !important;
      align-items: center;
      gap: 6px;
      padding: 10px 12px 8px;
    }
    [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child > :first-child {
      display: none !important;
    }
  }
  /* The tab strip stays clear of the toolbar: the toolbar (the close ✕ on
     this host — the config-file button is hidden below) is absolutely
     positioned over the nav row's right end (#105 A' — it stays at its
     React home in the content column; see below). The strip is pinned to
     ONE horizontal scroller: flex-wrap:nowrap + overflow-x:auto.
     2026-09-25, rc.2 portal regression: 0.1.7-rc.1 rendered this sheet in
     place (inside the app frame); rc.2 wraps it in
     createPortal(..., document.body) — diffed rc.1 vs rc.2 bundles, no
     createPortal before — so every [data-mobile-nav="frame"]-scoped
     dialog rule (the frame-era single-row scroller in compat.css among
     them) went dead the moment the overlay became a direct body child.
     What survived was this rule's own flex-wrap:wrap, which had been
     losing to the host's nowrap scroller and now had nothing to lose to:
     the cells broke into uneven rows (3/2/3/2/1 at 402px) whose first row
     slid under the 138px toolbar (config-file button + close) — the
     settings-sheet half of the owner's 2026-09-25 report. Pinning the
     scroller here makes the geometry host-generation independent again;
     the cells keep flex-shrink:0 + nowrap (rule below), the strip
     scrolls, and the hairline scrollbar is the affordance. The scroller
     VIEWPORT stops short of the toolbar zone: margin-right = toolbar
     width (36: the 32px round close + 4px) + 6px gap (measured
     2026-09-24) reproduces the reparent-era scroller geometry (its box
     ended 6px short of the toolbar). The strip must be anchored by its
     class. */
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navList"] {
    flex: 1 1 auto;
    min-width: 0;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    overflow-x: auto !important;
    overflow-y: hidden !important;
    gap: 6px;
    margin-right: 42px;
    scrollbar-width: thin;
    -webkit-overflow-scrolling: touch;
  }
  /* Hairline scrollbar for the tab strip: the default WebKit scrollbar
     reads fat on a phone; 2px keeps the scroll affordance without the
     bulk. (Portal-aware copies of the frame-scoped rules in compat.css,
     which died with the rc.2 portal move.) */
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navList"]::-webkit-scrollbar {
    height: 2px !important;
  }
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navList"]::-webkit-scrollbar-thumb {
    background: var(--dsw-alias-border-l2, rgba(0, 0, 0, .22)) !important;
    border-radius: 1px !important;
  }
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navList"]::-webkit-scrollbar-track {
    background: transparent !important;
  }
  /* Cells stay whole inside the scroller: no shrink, no wrap, compact
     metrics. (Portal-aware copies of the frame-scoped rules in compat.css,
     which died with the rc.2 portal move.) */
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navCell"] {
    flex: 0 0 auto !important;
    white-space: nowrap !important;
    padding: 6px 8px !important;
    gap: 6px !important;
    font-size: 13px !important;
    justify-content: flex-start !important;
  }
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navCell"] svg {
    width: 14px !important;
    height: 14px !important;
    flex: none !important;
  }
  /* 设置弹层的「打开配置文件」（dsh-client-ui-settings-general 的 SettingsDocumentAction，
     id open-document，经 settings.action 槽渲染进标题行 VOzbGW_header > VOzbGW_actions，
     与关闭 ✕ 同排、在其左侧）在整个移动档隐藏（owner 2026-11-05）：手机上打开的是一个
     宿主本机文件，几乎用不上，却占掉标题行约 94px。锚宿主自己的槽包装
     div[data-slot="settings.action"]（renderer SlotOutlet，display:contents），并限定在
     设置弹层 [data-shortcut-modal="settings"] 内；槽里目前只有这一个贡献者。✕ 是 _actions 的
     兄弟、不在槽里，出口不受影响。桌面档不在本移动块内，保持原样。
     旧 0.1.x 的工具栏五条（锚「面板末子里的 _header」：钉右上角、圆底 ✕、热区、藏
     _actions）已删：0.2.2 的面板末子是 VOzbGW_options，那条链 0 命中。 */
  [aria-modal="true"][data-shortcut-modal="settings"] [data-slot="settings.action"] {
    display: none !important;
  }
  /* 关闭键热区（手机与平板同一条）：宿主 ✕ 是 28px，::after 四向外扩 8px 到 44px。配置文件
     按钮隐藏后 ✕ 是标题行唯一的控件，左侧无邻居；右侧落在面板内边距里（手机 header
     padding-right 16、平板 14，外扩 8 不出面板），下方是导航页签条的上内边距（手机 12px，
     平板 nav 在左列、与 header 不相邻），不压任何可点控件。 */
  [aria-modal="true"][data-shortcut-modal="settings"] > [class*="_header"] > button:last-child {
    position: relative;
  }
  [aria-modal="true"][data-shortcut-modal="settings"] > [class*="_header"] > button:last-child::after {
    content: "";
    position: absolute;
    inset: -8px;
    border-radius: 50%;
  }
  /* Appearance mode cards: the official cube row renders three tall
     vertical cards (~268px) that eat half the sheet. Turn them into a
     compact horizontal trio (icon + label inline, equal widths).
     Relies on the official cube-row class name of this version. */
  [aria-modal="true"] [class*="_cubeRow"] {
    gap: 6px;
  }
  [aria-modal="true"] [class*="_cubeRow"] > * {
    flex: 1 1 0;
    flex-direction: row !important;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 10px 8px;
    min-height: 0;
  }
  /* Content: the options scroll area gets bottom breathing room so the last
     row never sits flush against the sheet's rounded corner. */
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :last-child {
    flex: 1 1 auto;
    min-height: 0;
  }
  [aria-modal="true"]:is([data-shortcut-modal="settings"], :has(> :first-child > :last-child > button + button)):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :last-child > :last-child {
    padding: 0 12px 24px;
  }
  /* 快捷键弹层在手机上的落地形态。上面那条 :not([data-shortcut-modal="shortcuts"])
     只是把它从设置面板家族里摘出来、还它官方的内部排版（2026-09-25 实测：纵向列
     回来了、标题「快捷键」回来了、列表 441px 可滚、无横向溢出、docScrollWidth
     恒 390）。但官方的外框在手机上仍会「抽搐」：宿主 Modal 的 _root 是
     position:fixed; inset:0; align-items:center（视口居中），而弹层打开时会自动
     聚焦搜索框（实测 activeElement = INPUT「搜索快捷键」），手机随即弹软键盘 ——
     视口一缩，居中卡片就整体重排/回弹，肉眼即抖动。所以这里给它插件自己的「纸片」
     几何：顶部锚定（键盘怎么变，上缘都钉在 12px）+ 与设置面板同款左缘/宽度/圆角/
     入场动画。高度沿用宿主的 600px：nhfO0a_contents 是 flex:1 1 0%，要有一个确定的
     高度才撑得开列表，故不改成 auto；max-height 再按视口收口，超出的部分进列表自己
     的 scroll（_list 已是 flex:1 + min-height:0 + overflow-y:auto），与设置面板同款。
     宿主那 30px 的 translateY 是桌面居中卡的微调，顶部锚定后必须归零。 */
  [aria-modal="true"][data-shortcut-modal="shortcuts"] {
    position: absolute !important;
    left: 8px !important;
    top: calc(var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) + 12px) !important;
    width: calc(100vw - 16px) !important;
    max-width: calc(100vw - 16px) !important;
    /* 同上：键盘不进这层的高度。这一层下面就是键盘，卡片缩一次就一定被看见，
       所以用「不含键盘的视口高度」定高 → 点搜索框时卡片纹丝不动，键盘盖住下半截。 */
    max-height: min(760px, calc(var(--dsh-web-mobile-vh, 100dvh) - 24px - var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)))) !important;
    /* max-height transition removed 2026-12 (layout property → per-frame relayout
       of the whole shortcuts card). The card lands on its final height. */
    transform: none !important;
    border-radius: 14px !important;
    /* 不做透明度淡入。改动前（#124 修法二刀，2026-09-25）设置面板的
       dsh-web-mobile-sheet-in 还带 opacity 段，而本层叠在**同样全宽全白**的
       设置面板上，淡入的 .22s 里两层文字互相透出：CDP screencast 逐帧实拍
       （390×844）第 10-15 帧能看到「权限/语言/外观」与「快捷键速查/新会话」
       重影，肉眼就是「闪」。该刀后 sheet-in 已是纯滑入，不再有透明度重影的
       机制；本层维持瞬时出现（不写 animation 会落回宿主的 _modalEnter，
       同样是透明度淡入）；遮罩自己的淡入保留，整体仍是一次正常的弹层出现。 */
    animation: none !important;
  }
  /* 手机档收掉搜索行（报障人拍板 2026-09-25：「加回来又闪了，不要这个了，手机上也不怎么用」）。
     因果已由报障人两次实机复现钉死：**行在 → 打开就闪；行藏 → 不闪**。机理：宿主 Modal 会把
     焦点抢到 [data-modal-autofocus]（就是这个搜索框），键盘在弹层打开那一瞬就抬起来，布局
     视口随之 754→471，整页重排 —— 就是「全屏闪」。收掉这个唯一的文本输入，弹层里就再也
     弹不出键盘，那一步不存在；而不是靠 focus 影子去拦（那条守卫在这台引擎上并不总是拦得住）。
     只做 CSS 隐藏，**绝不删宿主节点**：宿主是 React 渲染的，删掉它卸载时 parent.removeChild
     会抛 NotFoundError，被 SlotErrorBoundary 吞掉后整个 slot 变空白（见 pitfalls「搬宿主
     React 节点」）。想恢复搜索只需删掉这两行，但要接受打开瞬间那一下全屏闪。 */
  /* 手机档（窄屏）才收；768–1023 的平板档与桌面档照旧保留搜索
     （报障人 2026-09-25 拍板：「手机端不要了，平板电脑端照旧」）。 */
  @media (max-width: 767px) {
    [aria-modal="true"][data-shortcut-modal="shortcuts"] [class*="_searchRow"] {
      display: none !important;
    }
  }
  /* 这一层的遮罩也在每次挂载时跑宿主的 _modalEnter（0.2s 透明度淡入）：全屏亮度在
     0.24 档上渐变一次，肉眼看就是「全屏闪」。上一版只掐了卡片自己的动画、**故意保留**
     了遮罩的淡入；报障人 2026-09-25 的反馈（「全屏闪」）说明那一步同样看得见。
     这里连同卡片一起瞬时化：弹层与遮罩同帧出现、同帧消失，中间没有渐变。 */
  :has(> [aria-modal="true"][data-shortcut-modal="shortcuts"]) > [class*="_mask"]::after {
    animation: none !important;
    /* 手机档这个弹层只能从设置面板里打开，而设置面板自己已经压了一层 0.24 的遮罩；
       再叠一层就是全屏暗度 0.24 → 0.42 的一步 —— 报障人说的「全屏闪」。这一层不再
       重复变暗：屏幕的整体明暗在弹层开合前后完全一致，剩下的变化只有卡片本身。 */
    background: transparent !important;
  }
  /* --- 插件管理页（dsh-client-ui-plugin-manager）：整卡 / 整行可点 ---
     2026-10-07 店主：「打开如图里面的功能，需要点击那些加黑字体才行」。读宿主源码确认到两层：
     ① 宿主**已经**给标题按钮铺了整卡覆盖层（「.cardOpen:after{position:absolute;inset:0}」 配
        「.cardLink{position:relative}」，标准 stretched-link）；
     ② 但卡片 DOM 顺序是 icon → titleRow(button) → **cardDesc**，描述是个 -webkit-box 盒子，
        绘制顺序排在覆盖层**之后** ⇒ 描述整块把点击吃掉，点它什么都不发生；只有标题（按钮自身）
        与描述以外的细缝能开详情。
     所以本规则不是「再加一层」，而是**把覆盖层抬到描述之上**（z-index），并把卡片里的其它
     交互件（开关等）抬得更高，保证它们仍能单独点。
     根节点仍钉 「position: relative」：一旦宿主换代不再给 cardLink 定位，「inset:0」 的包含块会
     落到更外层 —— 覆盖层铺满整页，就成了「点哪都开第一个插件的详情」。
     2026-10-08 补：宿主的条目根有**三种**（li[data-plugin-package] 包卡片、li[data-plugin-row]
     包详情里的行、li[data-plugin-item] 官方 item 卡）。item 卡（plugins.item 槽）当初漏了 ——
     真机症状正是「有开关的包卡片能整卡点，从『终端』起的 item 卡只有加黑标题能点」。 */
  li[data-plugin-package],
  li[data-plugin-row],
  li[data-plugin-item] {
    position: relative !important;
  }
  li[data-plugin-package] button[class*="_cardOpen"]::after,
  li[data-plugin-row] button[class*="_rowOpen"]::after,
  li[data-plugin-item] button[class*="_cardOpen"]::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    /* 关键一行：压过同卡片里的描述/徽标等静态盒子（宿主那层没有 z-index）。 */
    z-index: 1;
  }
  li[data-plugin-package] :is(button:not([class*="_cardOpen"]), a, input),
  li[data-plugin-row] :is(button:not([class*="_rowOpen"]), a, input),
  li[data-plugin-item] :is(button:not([class*="_cardOpen"]), a, input) {
    position: relative;
    /* 比覆盖层高一档：开关等控件仍在覆盖层之上，可单独点。 */
    z-index: 2;
  }

  /* ---------- sidebar panel enter / exit (see effects/panel-exit.ts) ----------
     A sidebar panel REPLACES the main area. Two motions, both short and
     horizontal, matching the drawer's own rail-in (.15s, translate + fade):
       · enter — the panel slides in from the right;
       · exit  — the panel does NOT animate out; the conversation it hands the
         main area back to fades in instead.
     The asymmetry is deliberate. selectPanel(null) remounts the whole
     conversation and that commit blocks the main thread long enough to matter
     (measured on a phone: ~390 ms for a long session), so fading the panel out
     first would leave the screen blank for that whole window — panel already
     transparent, conversation not mounted yet. Keeping the panel opaque until
     the commit means the two swap on one frame.
     The enter rule is a CSS condition on purpose: :has() matches in the same
     commit that swaps the main slot, so the animation is already running at the
     element's first style resolution and there is no full-opacity frame first.
     The exit marker is set by JS before the swap for the same reason. */
  @keyframes dsh-web-mobile-panel-in {
    from { opacity: .55; transform: translateX(100%); }
  }
  /* Deliberately NOT reusing dsh-web-mobile-fade. The reason is the GHOST tail,
     not the whole exit: since 2026-10-12 the reveal side compares Animation
     objects (panel-exit.ts finishMain reads event.animationName only for the
     ghost), and the ghost cleanup still listens on animationend BY NAME
     (panel-exit.ts ghostEnd). dsh-web-mobile-fade also runs on the dialogs,
     which are frame descendants too — reusing it would end the ghost early.
     (The backdrop carried it until 2026-11-08; the dialogs alone still block
     the reuse.) Comment corrected 2026-10-13 (was claiming the whole exit
     listens by name; the code had moved on). */
  @keyframes dsh-web-mobile-panel-reveal {
    from { opacity: 0; transform: translateX(-14px); }
  }
  [data-mobile-nav="frame"]:has([class*="panelRow"][aria-current="page"]) [class*="_centerCol"] > * > * {
    animation: dsh-web-mobile-panel-in var(--dsh-ui-motion-dur-slow) var(--dsh-ui-motion-ease-decel) backwards;
  }
  [data-mobile-nav="frame"][data-mobile-panel-exit]:not(:has([class*="panelRow"][aria-current="page"])) [class*="_centerCol"] > * > * {
    /* ease-out rather than the shared in-out curve: the panel vanishes and the
       conversation appears on the same frame, so the fade has to come up fast
       or the first frames read as a flash of empty background. */
    animation: dsh-web-mobile-panel-reveal var(--dsh-ui-motion-dur-fast) var(--dsh-ui-motion-ease-decel) backwards;
  }
  /* ---------- 面板进出：从侧面滑出 / 从原路滑回（2026-10-07 店主两轮报障） ----------
     ① 第一轮：「退出的时候看着跟掉帧一样，直接回到聊天界面」—— 逐帧实测（390×844，插件页）：
        点返回后的**第一帧**面板元素就已从 DOM 消失，退场动画落在 0×0 空槽上。
     ② 第二轮：「空档有点久了……像打开侧边栏一样，从侧面滑出来，然后从原路返回」——
        上一版把切换推迟 220ms 等真面板滑完，结果会话重挂那次 commit（长会话 ~390ms）
        又往后挪了 220ms，空档反而更明显。
     终态：退场不再动真面板，而是把面板 clone 成**冻结快照**（panel-exit.ts 里的
     panel-ghost），**立刻**切换，让快照在合成器上滑回右侧 —— 主线程忙着重挂会话时它照样
     不掉帧；进场整屏从右侧滑入（时长与抽屉的 .28s 对齐），会话侧从左侧 14px 滑回。
     方向：进 = 从右往左推入，退 = 原路推回右侧。 */
  [data-mobile-nav="panel-ghost"] {
    position: fixed;
    inset: 0;
    z-index: var(--dsh-z-menu-panel, 1200);
    pointer-events: none;
    overflow: hidden;
    background: var(--dsw-alias-bg-layer-1, #fff);
    animation: dsh-web-mobile-panel-ghost-out var(--dsh-ui-motion-dur-base) var(--dsh-ui-motion-ease-standard) both;
  }
  [data-mobile-nav="panel-ghost"] > * {
    width: 100%;
    height: 100%;
  }
  @keyframes dsh-web-mobile-panel-ghost-out {
    to { opacity: .72; transform: translateX(100%); }
  }
  /* ---------- 长会话：消息块 content-visibility（2026-10-07 实测） ----------
     店主报「对话越长、切换/开侧边栏越卡」。真宿主取证（最长会话，中心列 ~6000 节点）：
       · 点抽屉那一拍 = 236ms longtask / 3 条（短会话 0ms），且随会话长度暴涨；
       · CPU profile：「(program)」（样式计算/布局/绘制）1216ms、宿主自己的
         「getAnimations({subtree:true})」 75ms、宿主 JS 个位数 ms、**插件 JS ≈ 8ms**
         ⇒ 代价是「大 DOM 的布局/绘制」，不是插件逻辑。
     这里让会话滚动区里的**消息块**自己跳过屏外内容的布局/绘制（窄选择器：只命中
     滚动区的直接子块，本次实测 3 个；宿主的 scrollBody 自身用 :not 排除）：
       · 运行时注入 A/B（同一会话，每臂 n=3）：点抽屉长任务 关 = 247/62/143ms
         （复测 386/206）→ 开 = **57/61/70ms**（紧致一条 ~60ms 带）；
       · 「contain-intrinsic-size: auto 320px」：auto 表示「渲染过就用记住的真实高度」，
         只有从未渲染过的块才吃 320px 兜底 ⇒ 本次实测 scrollHeight 17699 前后不变、
         置顶/置底位置正常，没有滚动跳变。 */
  [data-mobile-nav="frame"] [class*="scrollBody"] [class*="_scroll"]:not([class*="scrollBody"]) > * {
    content-visibility: auto;
    contain-intrinsic-size: auto 320px;
  }
  /* ---------- 文档预览的代码行：屏外行跳过布局/绘制（2026-10-09 实测） ----------
     报障场景：打开一份 13.4k 行文件的文档预览（DOM 23,662 节点）后整页卡死。
     真机读数（Android 16 WebView）：单帧最差 269 / 310 / 395 / 485 / 530ms，
     rAF 帧率掉到 2 / 5 / 17，长任务每秒合计最高 1031ms；加上下面这条规则后
     最长帧 33ms、帧率 88–119、长任务归零，只剩首次挂载建 React 元素的那几帧。
     代码行行高统一（约 20px），所以 contain-intrinsic-size 的估值精确，滚回很久
     以前的历史也不会跳滚动条 —— 这正是它与上面那条消息块规则（高度差异大、
     兜底给 320px）分开写的原因。
     选择器保持窄：只在移动 frame 内，且必须落在宿主文档预览模块自己的代码行
     容器里（dsh-client-ui-sidebar-documentpreview 的 TextPreview：_textDocument
     容器中的 _line 行）。同模块的 _preview 是更泛的词根，chat / conversation /
     deliverables 等别的宿主模块也有这个名字，纳入会越界改到那些面板，所以不收。
     这一条只省布局与绘制，不省 React 挂载的 JS，「切换会话」的卡顿不在它的射程内。 */
  [data-mobile-nav="frame"] [class*="_textDocument"] [class*="_line"] {
    content-visibility: auto;
    contain-intrinsic-size: auto 20px;
  }
  @media (prefers-reduced-motion: reduce) {
    [data-mobile-nav="frame"]:has([class*="panelRow"][aria-current="page"]) [class*="_centerCol"] > * > *,
    [data-mobile-nav="panel-ghost"],
    [data-mobile-nav="frame"][data-mobile-panel-exit]:not(:has([class*="panelRow"][aria-current="page"])) [class*="_centerCol"] > * > * {
      animation: none !important;
    }
  }
  :root[data-dsh-motion="reduced"] [data-mobile-nav="frame"]:has([class*="panelRow"][aria-current="page"]) [class*="_centerCol"] > * > *,
:root[data-dsh-motion="reduced"] [data-mobile-nav="panel-ghost"],
:root[data-dsh-motion="reduced"] [data-mobile-nav="frame"][data-mobile-panel-exit]:not(:has([class*="panelRow"][aria-current="page"])) [class*="_centerCol"] > * > * {
      animation: none;
    }


  /* ---------- DSHA 集成层：预设 chip 布局（宿主 @deepseek-ai/dsh-client-ui-agent-preset
     的 DSHA 补丁标记 .dsha-preset-header-anchor / [data-dsha-agent-preset]）。
     按 CSS 宽分两档，自动切换：
     ① 结构修正：图标与下拉箭头都是 position:absolute; left:0，会双双叠在
        「标准模式」文字上。这是宿主 DOM 决定的 bug，**任何手机档都要修** ——
        否则换到 768–1023 的平板/折叠屏就复现同一处叠字。
     ② 按 360px 实测钉出来的调优值（left 归零、团队 chip 在场时预设名 4 字上限）：
        只在「真·手机」档（CSS 宽 ≤ 767px，对齐上游 768px 平板档边界）生效；
        768–1023 保留上游手机 UI 的排布，不套这台手机的魔数。
     非 DSHA 宿主上没有这些标记，整块天然不命中（死规则）。 ---------- */
  [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor {
    order: 1;
    width: max-content;
    flex: 0 1 auto;
    min-width: 0;
    max-width: min(40vw, 130px);
    margin-left: auto;
  }
  [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor [data-dsha-agent-preset="header"] {
    display: inline-flex !important;
    align-items: center;
    gap: 4px;
    width: 100%;
    max-width: 100%;
    height: 36px !important;
    min-height: 36px !important;
    /* 左右内边距 6 → 4（2026-09-23 用户拍板）：与 6 → 4 的三级间隙一起，
       把「标准模式 / 智能体 / 文件夹」收成一组；文字本身不受影响。 */
    padding: 0 4px;
    border: 0;
    background: transparent;
    font: inherit;
    font-size: 12px;
  }
  [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor [data-dsha-agent-preset="header"] > svg {
    position: static !important;
    transform: none !important;
    flex: 0 0 auto;
  }
  [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor [data-dsha-agent-preset="header"] > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* 预设 chip 的 ⌄ 翻转（上游/DSHA 都没给这个 v 做开合指示；子代理 chip 有宿主自带的）。
     两件事必须同时成立才修得好：
     ① 上面那条 > svg 写过 transform: none !important，任何旋转都会被它压死 —— 这里用
        svg:last-of-type 提高特异性 + !important 接管，**不去删那条通用规则**（它还管着图标 svg）。
     ② 钩子各走各的：预设 chip 只有 aria-expanded 属性，子代理 chip 是宿主自己的
        .<hash>_disclosureOpen 类。所以这里只锚 [data-dsha-agent-preset="header"]，
        **完全不碰子代理芯片**，改这边不会把那边压掉。
     svg:last-of-type 取 chip 里最后一个 svg（下拉箭头）；只有一个 svg 时同样命中。
     时长 .12s 与子代理 chip 自带的 transition 一致，两个 v 观感统一。 */
  [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor [data-dsha-agent-preset="header"] > svg:last-of-type {
    transition: transform var(--dsh-ui-motion-dur-instant) var(--dsh-ui-motion-ease-standard);
  }
  [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor [data-dsha-agent-preset="header"][aria-expanded="true"] > svg:last-of-type {
    transform: rotate(180deg) !important;
  }
  @media (prefers-reduced-motion: reduce) {
    [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor [data-dsha-agent-preset="header"] > svg:last-of-type {
      transition: none !important;
    }
  }
  :root[data-dsh-motion="reduced"] [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor [data-dsha-agent-preset="header"] > svg:last-of-type {
      transition: none;
    }

  /* ② 真·手机档（CSS 宽 ≤ 767px）才生效的调优值。 */
  @media (max-width: 767px) and (pointer: coarse) {
    [data-mobile-nav="frame"] [data-phase] header .dsha-preset-header-anchor {
      /* 宿主 cubgiG_menuAnchor 带 left:-8px（原本是给弹层对位用的），
         手机上和标题窗口右缘叠 2px；这里把它拉回 0，整体右移 8px。 */
      left: 0 !important;
    }
    /* 智能体团队 Web 开启后头部多一个 Agent Team chip；预设名超过 4 个字就会
       把它挤掉（实测 6 个字时 Agent Team 被裁成「Agent Te」并压住文件按钮）。
       此时把预设名收成 4 个字 + 省略号 —— 完整名字在预设菜单里点开即达。 */
    [data-mobile-nav="frame"] [data-phase] header:has([data-team-action]) .dsha-preset-header-anchor [data-dsha-agent-preset="header"] > span {
      max-width: 4em;
    }
  }
  /* ---------- 会话行的 ⋯ 菜单在触屏常显（2026-09-22 交互契约） ----------
     宿主只在 :hover 和 menuOpen 时显示 _rowActions，而手机没有 hover。
     长按改名已于 2026-10-07 下线（真机上它依赖的事件重放到不了宿主），
     所以这个锚点是触屏到达重命名 / 分叉 / 归档 / 删除的唯一入口，必须常显。
     行内布局不动：标题是 flex:1 + min-width:0，自己让位并省略；host 的
     time / pinIndicator 保持原样。只作用于抽屉里的会话行，搜索行
     （searchResultRow）不受影响。 */
  [data-mobile-nav="frame"] [class*="sessionRow"] [class*="_rowActions"] {
    display: inline-flex !important;
  }
  /* ---------- 归档 / 置顶快捷按钮在手机档收进 ⋯ 菜单（issue #154） ----------
     宿主把两颗快捷按钮注册进「sidebar.workspaces.session.row.action」槽位
     （archive order 100 / pin order 200）；_rowActions 一常显，抽屉里每一行
     就多两颗图标、行尾发挤，而手机用户多数并不需要这两个入口。四个动作
     （归档 / 取消归档 / 置顶 / 取消置顶）在 ⋯ 菜单里都有，所以按宿主自己的
     aria-label 精确匹配隐藏它们——⋯ 锚点的 label 含会话标题（「会话“X”的
     操作」/「Session actions for X」），精确匹配不会误撞。宿主字典目前只有
     zh/en 两套（2026-10-10 核对 0.2.0-rc.2 产物），换到别的语言时本规则静默
     失效：按钮照常显示，不会隐藏错东西；第三方注册进同一槽位的快捷按钮也
     不动。 */
  [data-mobile-nav="frame"] [class*="sessionRow"] [class*="_rowActions"] :is([aria-label="归档会话"], [aria-label="取消归档"], [aria-label="置顶会话"], [aria-label="取消置顶"], [aria-label="Archive session"], [aria-label="Unarchive session"], [aria-label="Pin session"], [aria-label="Unpin session"]) {
    display: none !important;
  }

  /* ---------- 抽屉会话行的行内热区（手机 + 平板竖屏） ----------
     宿主行内操作按钮只有 16×16（真机实测 2026-10-29：三个按钮彼此相隔 31px，
     手指点不中）。宽屏触屏档把它提到 40×40（misc.css.ts 的
     @media (min-width:1024px) and (pointer:coarse)），但那条只覆盖 ≥1024：
     手机档（≤767）与平板竖屏（768-1023）都还是 16×16，其中平板竖屏连可见性
     都没有（宿主只在 :hover / menuOpen 显示 _rowActions，而触屏没有 hover）。
     这里按 MOBILE_QUERY 统一口径：行抬到 44px、按钮盒 40×40、图标仍是 16px。
     可见性由上面的 frame 作用域规则负责；本块在同一个外层媒体查询里，不再重复
     媒体条件，也不加 !important（选择器特异度已高于宿主规则）。 */
  [data-mobile-nav="frame"] [class*="sessionRow"] {
    min-height: 44px;
  }
  [data-mobile-nav="frame"] [class*="sessionRow"] [class*="_rowActions"] {
    gap: 4px;
  }
  [data-mobile-nav="frame"] [class*="sessionRow"] [class*="_rowActions"] button,
  [data-mobile-nav="frame"] [class*="sessionRow"] [class*="_rowActions"] [role="button"] {
    width: 40px;
    height: 40px;
    min-width: 40px;
    min-height: 40px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border-radius: 10px;
  }

  /* ---------- 提问卡（ask-user）头部按钮热区（issue #140） ----------
     宿主 dsh-client-ui-user-questions 的 QuestionComposer 头部两颗图标按钮
     ——「收起问题卡片」与「放弃整组问题」——官方 24×24px、headerActions
     gap 4px，远低于触控下限；「放弃」紧贴「收起」（放弃 = pending.cancel()
     后 actions.clear，整组草稿不可恢复地清空，宿主无确认），单手误触即丢
     内容。手机档原地放大命中盒（::after 透明扩展，墨迹与版式零变化），
     同时拉开两颗按钮的节距：24px 按钮 + 12px gap + ±4px 扩展 = 32px 命中
     盒、命中盒之间净空 4px——扩展幅度若超过节距的一半，两颗命中盒会互相
     重叠，反而制造新的误触，这是本组数值的硬约束。
     作用域：头部动作区专用（_headerActions 后代），翻页器的 prev/next 也
     是同族 iconButton，但节距只有 6px，吃不下 ±4px 扩展，不掺和。哈希族
     Mbwy4a_ 是该包 QuestionComposer.module.css 的稳定前缀，哈希变更时整组
     规则自动失效，不误伤别家（哈希子串锚，非后缀锚，见 pitfalls「哈希子
     串」）。 */
  [class*="Mbwy4a_headerActions"] {
    gap: 12px !important;
  }
  [class*="Mbwy4a_iconButton"] {
    position: relative;
  }
  [class*="Mbwy4a_headerActions"] [class*="Mbwy4a_iconButton"]::after {
    content: '';
    position: absolute;
    inset: -4px;
  }
  /* ===== 提问卡（ask_user_question）：横滑收敛 / 正文列宽 / 全屏回答 =====
     2026-10-25 owner 真机三报障（360×792 竖屏、792×360 横屏，DSHA WebView
     0.2.1-rc.3）：① 卡片正文能左右滑（截图里文字被横向滚过、左侧被截断）；
     ② 长问题 + 键盘弹起后答案框看不见字（「收起键盘才看到」），内容上下猛跳；
     ③ 滚卡片掉帧。本节只做 ① 与 ② 的几何；③ 的逐条归因见
     docs/maintenance/pitfalls.md §提问卡全屏。

     A. 横滑收敛。宿主 Mbwy4a_body 只写了 overflow-y:auto，另一轴被 CSS 计算成
        auto —— 任何比卡宽的子节点都能把它撑成横向滚动容器；而宿主只给
        Mbwy4a_field > * 加了 overflow-wrap:anywhere，_title / _description /
        _detail / _optionLabel / _reviewNote 五族都没有换行兜底（长 token 与长英文
        单词直接溢出）。手机档把横轴钉成 hidden，并给这五族补换行兜底；optionLabel
        与 description 是 _optionLine（flex 行）的子项，min-width:0 让它们真的能
        收缩到内容宽。刻意不用 overflow-x:clip：本代 WebView 上它与 overflow-y:auto
        组合按规范会退化成 hidden，同一结果却多一条要引擎理解的规则。

     B. 正文列宽。实测卡宽 ≈293 / 屏 360：_frame 左右各 clearance(16) + 16 = 32，
        正文列 = 卡宽 − _header 左右内边距：宿主 ≤720 档是 18/12 ⇒ ≈263，桌面档
        24/16 ⇒ ≈253（owner 报的 253 是后一档口径；同一段文字两次读数差 10px，这里
        按更窄的那个记）。≈70%，owner 看到的就是右边那片留白。手机档把 _frame 多吃的
        那 16px 还回去——对齐 composer 卡自己的列：宿主 uV2eYG_root 的左右 padding
        就是 --dsh-composer-side-clearance 本身，两张卡同一列；composer 卡同样带
        elevation 阴影，说明阴影不需要额外侧留白。_header 左右各收到 12/8（宿主
        ≤720 档是 18/12），与标题行的 12px 落点同一条线。
        数值取舍：侧留白绝不再压过 clearance —— 那是宿主给顶栏两个角按钮（left:8
        起、28px 宽）与抽屉/文件面板留的列，压过去正文列线就与顶栏 chip 错开；
        12/8 与 owner 已经验收过的标题行缩进同源，不再自造第二套边距。合计正文列
        253–263 → 308（+45~55px，≈17~22%）。只对 ≤767 真手机档生效，768–1023 平板保持宿主
        排布（与本文件「头部留白收紧」块同一约定）。

     C. 全屏回答（effects/question-fullscreen.ts 打 data-mobile-nav-question-full）。
        几何全部来自插件已维护的两个变量：可见带 --dsha-mobile-visible-vh（键盘会
        缩）与顶栏底 --mobile-nav-header-h；唯一的实测项是卡片下面那一截（frame 的
        上下 padding + 座位里 composer 自己的行），由效果量出来写成
        --dsha-mobile-question-reserve。卡片用 height + max-height 吃掉整条可见带，
        body（宿主 flex:auto;min-height:0;overflow-y:auto）滚动、footer（跳过/提交）
        恒在卡底。缺任一变量 ⇒ --dsha-mobile-question-band 变成 guaranteed-invalid
        ⇒ 两条声明各自回落 auto / 宿主自己的 min(60vh,520px)（fail-open，画面回到
        宿主默认）。刻意不用 --dsh-web-mobile-vh：那是「键盘不缩」的稳定高度，给
        弹层定高用的；全屏回答必须跟着键盘让位，否则下半截还是被盖住。
        与 issue #245 的紧凑态共存：那条只把座位抬到 z-index 31（压顶栏 10）并收起
        dock 行，两节都挂在同一个 frame 上、都只读自己的标记，可以同时为真。
        _cardMinimized 让路：宿主的收起键仍然能把卡折回一行。 */
  /* @patch
     id: ask-question-card-phone
     for: dsh-client-ui-user-questions 的 QuestionComposer.module.css（哈希前缀 Mbwy4a_：_frame / _card / _body / _header / _headerActions / _title 等）与其宿主 composerSeat
     why: 宿主卡片把 overflow-x 计算成 auto 且只给自定义回答框补了换行；60vh 定高在 adjustResize 的 WebView 上随软键盘缩，回答框因此被滚出 body 可视区。插件不能在宿主包里改这两件事，只能在自己的手机档样式表里收横轴、补换行、按实测可见带重算高度
     until: 宿主把 Mbwy4a_body 的 overflow-x 钉成 hidden/clip 并给五族文本补换行、或卡片自带「展开」形态与键盘感知定高 —— 届时整节删除
     test: tests/question-fullscreen.test.ts
  */
  [data-mobile-nav="frame"] [class*="Mbwy4a_body"] {
    min-width: 0;
    overflow-x: hidden !important;
  }
  [data-mobile-nav="frame"] [class*="Mbwy4a_title"],
  [data-mobile-nav="frame"] [class*="Mbwy4a_detail"],
  [data-mobile-nav="frame"] [class*="Mbwy4a_reviewNote"] {
    overflow-wrap: anywhere;
  }
  [data-mobile-nav="frame"] [class*="Mbwy4a_optionLabel"],
  [data-mobile-nav="frame"] [class*="Mbwy4a_description"] {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  /* B 的 header 锚必须排掉 _headerActions：class 属性里 "Mbwy4a_header" 是
     "Mbwy4a_headerActions" 的前缀子串（pitfalls §哈希子串：前缀重叠片段用 :not
     防误伤），少了这个 :not 就会把动作行的 padding 一起改成 10px 8px 0 12px。 */
  @media (max-width: 767px) and (pointer: coarse) {
    [data-mobile-nav="frame"] [class*="Mbwy4a_frame"] {
      padding-left: var(--dsh-composer-side-clearance, 16px) !important;
      padding-right: var(--dsh-composer-side-clearance, 16px) !important;
    }
    [data-mobile-nav="frame"] [class*="Mbwy4a_header"]:not([class*="Mbwy4a_headerActions"]) {
      position: relative;
      padding: 10px 8px 0 12px !important;
    }
    /* 2026-10-25 owner 真机反馈「你提的问题右边有一大片留白，真的舒服吗」：
       宿主把动作行（收起/关闭 + 我们注入的展开）当普通 flex 项摆在同一行，
       「_headingBlock」 只有 min-width:0、没有 flex-grow —— 三颗 24px 图标 + 12px
       gap（我们扩过 gap）合计 ≈96px 的**整块**列被从正文里永久扣掉：问题正文
       只有卡宽 − 96 − 16gap ≈ 230px（≈ 屏宽的 64%），而且每一行都短、右侧永远
       空一截。图标只在卡头那一行有用，正文没理由陪着让位。
       改法：动作行脱离 flex 流（绝对定位到卡头右上），headingBlock 吃满整行；
       首行之下不再被图标占用。代价是 eyebrow 必须自己让开图标列（短标题，
       margin-right 给足 116px 即可，长了它会换行而不是压到正文）。
       40px 顶部：8 行高 + 图标 24px + 两次 4px 呼吸，标题第一行不会钻到图标
       底下（实测图标底边 30，标题顶边 34）。
       间距 2026-10-25 二批由 6 改 20：44px 热区要求三颗图标两两中心距 ≥44px，
       否则外扩的命中盒会彼此叠住、抢同一笔（见下一条）。可见图标仍是 24px，
       整排从 84px 变 112px；动作行 top 6 → 10 让 44px 热区整块落在卡片内。 */
    [data-mobile-nav="frame"] [class*="Mbwy4a_headerActions"] {
      position: absolute;
      /* 10 而不是 6：宿主 _card 是 overflow:hidden，热区顶边要落在卡片内
         （6 − 10 = −4 会被裁掉 4px，44 只剩 40）。10 − 10 = 0，整 44 都在卡内；
         图标可见位置随之下移 4px（底边 34），仍不超过正文顶边。 */
      top: 10px;
      right: 6px;
      gap: 20px !important;
      z-index: 1;
    }
    /* 三颗图标的 44px 热区（2026-10-25 二批，owner 拍板「拉到 44」）：
       宿主只给 _iconButton 24×24 的盒子，本插件注入的展开键同样 24×24；
       24 + 20 间距 = 44，据此把每颗的透明 ::after 外扩 10px：44×44，相邻热区
       刚好相接、不重叠（再大就互相抢笔，见上一条 gap）。::after 只管命中，
       可见尺寸 / 圆底 / 行高一律不动（与 035dd21 的 44px 热区同一手法）。
       纵向会伸进正文首行右侧约 13px（热区 y 6~50、正文顶边 33）：正文不可点，
       可接受；换来的是 44px 的最小命中。 */
    [data-mobile-nav="frame"] [class*="Mbwy4a_headerActions"] [class*="Mbwy4a_iconButton"] {
      position: relative;
    }
    [data-mobile-nav="frame"] [class*="Mbwy4a_headerActions"] [class*="Mbwy4a_iconButton"]::after {
      content: '';
      position: absolute;
      inset: -10px;
    }
    [data-mobile-nav="frame"] [class*="Mbwy4a_headingBlock"] {
      flex: 1 1 100%;
      min-width: 0;
    }
    [data-mobile-nav="frame"] [class*="Mbwy4a_eyebrow"] {
      /* 112（三颗 24 + 两个 20 间距）+ 6 右距 − 8 卡头右内边距 + 4 呼吸 ≈ 116：
         图标列整体右移后，eyebrow（短标题）不能钻到里面。 */
      margin-right: 116px;
    }
    /* 正文可读性（owner 两轮口径）：第一轮「太挤」→ 16/24；第二轮「字体缩小一点，
       但不要太缩小」→ 15/23。取宿主手机档正文族的字号（15px），只把行距从 21 抬到
       23 —— 字号不动、行距放宽，是同一密度带里最保守的一档，不再自创刻度。
       首行 padding-top 2：图标底边 30，标题顶边 = 10 + 16 + 5 + 2 = 33，仍不重叠。
       Markdown 段落（_detail 走 MarkdownText）补 8px 段距，末段不留尾隙。 */
    [data-mobile-nav="frame"] [class*="Mbwy4a_title"] {
      padding-top: 2px;
      font-size: 15px;
      line-height: 23px;
      /* owner 第三轮（2026-10-25）：问题正文本身也要封顶 —— 超长问题现在会把卡头
         撑到占满整张卡（body 被压成一条缝、底部按钮被顶出可视区）。宿主把 question
         正文渲染成 header 里的 h2、header 是 flex-shrink:0，所以正文多长卡头就多高。
         这里让正文自己变成和下面选项区同族的滚动容器：超过 min(34vh,232px) 就在
         标题内部滚动（键盘态 vh 会缩，232 是竖屏 360×792 下 34vh≈269 的封顶值，
         保证 body 至少还剩半屏可用）。2026-10-25 第三轮再次收窄：owner 实测
         「问题区还是太长，再缩 1/3」→ 34vh/232px 的三分之二 ≈ 23vh/155px
         （约 6~7 行正文），问题区与选项区高度观感终于同级。
         overscroll-behavior:contain 防止滑到底后
         把会话一起带走；touch-action 按全库约定写 pan-y pinch-zoom。
         2026-11-03 owner 第四轮：封顶撤掉——全屏了问题区仍被压在 155px 里滚，
         两个滚动区观感割裂。改为「整张卡一个滚动区」（见下方 card-single-scroll）：
         问题正文按自然高度排，问题与选项一起滚，卡高仍由宿主 min(60vh,520px)
         或全屏带决定。 */
    }
    /* @patch
       id: question-card-single-scroll
       for: dsh-client-ui-user-questions 的 QuestionComposer（Mbwy4a_card > header + body + footer；
            宿主 card overflow:hidden、header flex-shrink:0、body 是唯一滚动区）
       why: 宿主让问题正文（header 里的 h2）不参与滚动，长问题会把 body 压成一条缝；
            插件不能改它的 DOM，只能把滚动区从 body 换成整张卡
       until: 宿主让 header 参与滚动或自己给长问题限高
       test: tests/question-fullscreen.test.ts
    */
    [data-mobile-nav="frame"] [class*="Mbwy4a_card"]:not([class*="Mbwy4a_cardMinimized"]) {
      overflow-x: hidden !important;
      overflow-y: auto !important;
      overscroll-behavior: contain;
      touch-action: pan-y pinch-zoom;
      scrollbar-width: none;
    }
    [data-mobile-nav="frame"] [class*="Mbwy4a_card"]::-webkit-scrollbar {
      display: none;
    }
    /* body 不再自己滚：按内容自然高度排，滚动交给卡片。两轴都必须是 visible ——
       上面 A 节给 body 钉的 overflow-x:hidden 会让它仍是一个滚动容器（另一轴被算成
       auto），加上宿主的 overscroll-behavior:contain，手指落在选项区时滑动停在 body
       里、传不到卡片（owner 实测「问题区能滑、回答区动不了」）。横向裁切挪到卡片上。 */
    [data-mobile-nav="frame"] [class*="Mbwy4a_card"]:not([class*="Mbwy4a_cardMinimized"]) > [class*="Mbwy4a_body"] {
      flex: 0 0 auto !important;
      overflow: visible !important;
      overscroll-behavior: auto !important;
    }
    /* 提交 / 跳过按钮钉在卡片底：卡片 padding-bottom 10px，sticky 用 -10px 贴到底边，
       底色取卡片同色并向下补 10px，滚动内容不会从按钮下面透出来。 */
    [data-mobile-nav="frame"] [class*="Mbwy4a_card"]:not([class*="Mbwy4a_cardMinimized"]) > [class*="Mbwy4a_footer"] {
      position: sticky;
      bottom: -10px;
      z-index: 1;
      background: var(--dsw-specific-input-major);
      padding-top: 8px !important;
      padding-bottom: 10px !important;
      margin-top: 4px !important;
      margin-bottom: -10px !important;
    }
    /* 排版微调（owner 2026-10-25）：问题区与选项区之间加一条分隔线——两段内容
       同色同字重，靠留白分不开，读起来像一段连续文字。用 0.5px 光学细线
       （本库弹层/卡片的既有刻度，见 b-end 的那套 0.5px 微边框约定）。颜色取宿主
       描边色阶的第二档 --dsw-alias-border-l2：l1 在真机上「几乎看不见」，l2 是宿主
       自己给浮层描边用的那一档（elevation-stroke-color 也是它），「看得见但不显眼」；
       深浅仍随主题走，不自造色值。
       线画在 header 的 border box 上 = 卡片整宽，与卡片的圆角裁剪路径一致；
       padding-bottom 2 → 8 给线上下各留呼吸。 */
    /* 线画在伪元素上而不是 border：owner 三轮口径（l1「几乎看不见」→ l2「太深了」）
       说明要的是两档之间。同一个 token 加 opacity 比再找一档色值可控，也仍然跟随
       主题（深浅两侧都比 l2 淡同样的比例）；0.5px 高度 = 本库的微边框刻度。 */
    [data-mobile-nav="frame"] [class*="Mbwy4a_header"]:not([class*="Mbwy4a_headerActions"]) {
      position: relative;
      padding-bottom: 8px;
    }
    /* 2026-11-03 owner 第四轮：问题与选项改成同一个滚动区后，分隔线去掉
       （「问题区和回答区中间的细线去掉」）。header 的 padding-bottom 8 保留作留白。 */
    [data-mobile-nav="frame"] [class*="Mbwy4a_options"] {
      padding-left: 8px;
      padding-right: 8px;
    }
    [data-mobile-nav="frame"] [class*="Mbwy4a_detail"] p {
      margin: 0 0 8px;
    }
    [data-mobile-nav="frame"] [class*="Mbwy4a_detail"] p:last-child {
      margin-bottom: 0;
    }
  }
  /* C：展开/收起按钮，与宿主那两颗 24px 图标键同盒。三颗统一 44×44 命中盒
     （::after ±10；间距 20 见上面手机档「三颗图标的 44px 热区」一条），
     可见图标仍是 24px。 */
  [data-mobile-nav="frame"] [class*="Mbwy4a_headerActions"] [data-mobile-nav="question-expand"] {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    border-radius: 999px;
    background: 0 0;
    color: var(--dsw-alias-label-tertiary);
    cursor: pointer;
  }
  [data-mobile-nav="frame"] [class*="Mbwy4a_headerActions"] [data-mobile-nav="question-expand"]::after {
    content: '';
    position: absolute;
    inset: -10px;
  }
  [data-mobile-nav="frame"] [class*="Mbwy4a_headerActions"] [data-mobile-nav="question-expand"] svg {
    width: 14px;
    height: 14px;
  }
  [data-mobile-nav="frame"] [data-mobile-nav="question-expand"] .dsh-web-mobile-question-collapse {
    display: none;
  }
  [data-mobile-nav="frame"][data-mobile-nav-question-full] [data-mobile-nav="question-expand"] .dsh-web-mobile-question-expand {
    display: none;
  }
  [data-mobile-nav="frame"][data-mobile-nav-question-full] [data-mobile-nav="question-expand"] .dsh-web-mobile-question-collapse {
    display: block;
  }
  [data-mobile-nav="frame"][data-mobile-nav-question-full] [class*="Mbwy4a_frame"] {
    --dsha-mobile-question-band: calc(
      var(--dsha-mobile-visible-vh) - var(--mobile-nav-header-h) - var(--dsha-mobile-question-reserve, 0px)
    );
  }
  [data-mobile-nav="frame"][data-mobile-nav-question-full] [class*="Mbwy4a_card"]:not([class*="Mbwy4a_cardMinimized"]) {
    height: var(--dsha-mobile-question-band, auto);
    max-height: var(--dsha-mobile-question-band, min(60vh, 520px));
  }
  /* @patch
     id: zen-remote-header-yield
     for: dsh-zen-remote 2.2.5 的手机档 header reflow（headerActions 里注入 [data-mobile-nav="header-back"]，titleRow 改成 92px/1fr/92px 三栏，titleCluster 靠 display:contents 变成直系 grid 项）
     why: 本插件 0.2.x 块对 _titleCluster 的 display:flex !important 会打败 zen-remote 的 display:contents，集群退化成一个 92px 的 grid 项，再减 34px 预留只剩 58px，注入的 44px 返回键被 overflow-x:auto 裁掉；改 titleRow 列模板会把 zen-remote 的三栏整体压平、返回键落到右上，不能治根
     until: dsh-zen-remote 不再重排 header，或它改为不依赖 display:contents 的稳定槽位，届时删本块
     test: tests/a2-header-gating.test.ts
  */
  @media (max-width: 767px) and (pointer: coarse) {
    /* zen-remote 2.2.5 的手机档 home CSS 把本插件的 toggle 藏了，32px 的开关座位
       在这条路径上是死空间；归零后返回键落在 x≈8 的原生位，而不是 x≈40。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has([data-mobile-nav="header-back"]) [class*="_titleRow"] {
      padding-left: 0 !important;
    }
    /* 让回 zen-remote 的三栏：集群不生成盒子，crumbs / headerActions 直接落进它的 grid。
       只在 header-back 在场时生效——没装 zen-remote 的页面仍走共用档的 flex 集群。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has([data-mobile-nav="header-back"]) [class*="_titleCluster"] {
      display: contents !important;
    }
    /* 共用档用 margin-left:auto + flex-end 把动作行贴右；在 zen-remote 的第 1 列里
       那会把返回键推离列首（实测 x≈118，落在 58px 滚动盒外），归零后它贴列左缘（x≈8）。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has([data-mobile-nav="header-back"]) [class*="_titleCluster"] > [class*="_headerActions"] {
      margin-left: 0 !important;
      justify-content: flex-start !important;
    }
    /* 共用档为了横滑窗保留 overflow:visible；zen-remote 的居中标题靠 hidden 裁边。 */
    [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]):has([data-mobile-nav="header-back"]) [class*="_titleCluster"] > [class*="_crumbs"] {
      overflow: hidden !important;
    }
  }
  /* ===== 对话区留白 + 输入框高度（2026-10-20，店主截图定档）=====
     店主三处「留白太多」＋「输入框太小」，只对真·手机档生效（平板保持上游排布）。
     真机读数（1380×3036，dpr≈3.83，下同）：
       · 思考行文字底 → 运行状态分隔线 99 设备px、分隔线 →「深度求索中」文字 59（合计 158）；
       · 「深度求索中」文字底 → 输入卡片上缘 82；
       · 回复正文文字底 → 动作行图标顶 112。
     每条都取宿主自己那一层旋钮，不碰别的间距（一次只动一处，便于逐条回滚）：
       ① 运行状态是宿主的稳定标记 [data-chat-running]，它自己声明 --dsh-chat-flow-gap:12px
          给自己的 margin-top 供值；分隔线内距是 8/10。首轮按「旋钮各自减半」落成 6/4/5，
          真机复测「思考行文字底 → 分隔线」只从 99 降到 63（约 64%，不是 50%）——
          因为两行文字各自的 29px 行盒里还有约 25 设备px 的固定行距收不掉。于是第二轮按
          「文字到文字减半」反推：三条边距合计压到 11px（运行状态 margin-top 4、分隔线上 3、
          下 4），实测 99 → 51、158 → 86，才是店主眼里的「一半」。这一条同时把宿主
          「turn-process 之后 16px」那一档压平（合计仍是 8px）；header 那套页签规则不参与。
       ② 「深度求索中」到输入卡片之间没有别的留白，就是聊天滚动区的 padding-bottom；
          同样是先 16 → 8（实测 82 → 50，只有 61%），再收到 6px（实测 82 → 42）。
          滚动区用「直接子节点带 data-chat-flow」认 —— 带这个标记的元素不止一处
          （step-process 的内容容器也带），靠「_scroll 祖先 + 直接子代」两点收窄才不会误伤。
       ③ 动作行挂在 turn-tail（[data-turn-tail]）里，与正文的间距 = 流间距 12px +
          动作行自身 margin-top 4px ⇒ 把承载它的 flowItem（data-chat-flow-kind="turn-tail"）
          的流间距压到 4px，合计 8px，正好一半。
       ④ 输入卡片内的上下分布（2026-10-20 二轮）：首轮把编辑器 min-height 抬到 40px，
          真机看「文字 ↔ 功能键」空出 19px（卡片 65 → 77），功能键离卡片底缘却只剩 2px，
          店主两处都不满意。改成「文字段落回原高 + 给功能键留出底部呼吸」：编辑器回到共用档
          的 28px（本条覆盖物一并撤掉），行内底部给 6px——功能键相对卡片底缘上移 6px（2 → 8），
          文字与功能键之间由 19 回到 7px，卡片净高 71px（键行 30px 时为 73px）。
          会话区底部吸底，长高只往上吃聊天区，底部 stats 行不位移。
       2026-10-20 十轮（店主：「不行太挤了，还原吧」）：七～九轮对消息流的收紧
       （turn-tail 内部 gap 0、userRow gap 2 与时间行盒 20、turn-process 5、上下文环命中盒 -3）
       已整段删除，全部回到宿主默认值（16 / 6 + 28 / 16 / -4）；上面 ①～④ 是本轮之前
       店主已逐条验收过的值，保留。 */
  @media (max-width: 767px) and (pointer: coarse) {
    [data-mobile-nav="frame"] [data-phase] [data-chat-running]:not(:first-child) {
      margin-top: 4px !important;
    }
    [data-mobile-nav="frame"] [data-phase] [data-chat-running] [class*="_runningDivider"] {
      margin: 3px 0 4px !important;
    }
    [data-mobile-nav="frame"] [data-phase] [class*="_scroll"]:has(> [data-chat-flow]) {
      padding-bottom: 6px !important;
    }
    [data-mobile-nav="frame"] [data-phase] [data-chat-flow-kind="turn-tail"] {
      margin-top: 4px !important;
    }
    [data-mobile-nav="frame"] [data-phase="active"] [data-composer-card] [class*="_row"]:has(> [class*="_trailing"]) {
      padding-bottom: 6px !important;
    }
  }
  /* ===== 输入区功能键尺寸（2026-10-20 三轮 → 四轮）=====
     三轮初版把整行盒子统一抬到 32px，真机看「很不协调：偏中间那几颗（权限 / 模型 /
     语音）下面很空」——圆键（加号、发送 / 停止）有可见圆底，盒子就是它的可见边界；
     中间几颗是**无底图标键**，盒子加高只会给图标多垫一圈透明空白，眼睛读到的是
     「图标变小了、下面还空着」。所以盒子尺寸按元素分档，不再统一：
       · 有可见圆底的：加号、📎、发送 / 停止 = 30px（比原来 28 大一档，比 32 收一档）；
         📎 也走这一档，margin-left 由 -8 收到 -9（盒子 +2px 的一半），图标中心原地不动；
       · 无底图标键（权限 / 模型 chip / 语音）= 盒子不动，靠**图标**变大，一律 18px：
         加号 14、权限 14（.iWlSmW_triggerIcon svg）、模型 16、📎 与主键 16；
       · 上下文环不动 —— 它本来就是 18px 的仪表，图标统一到 18 后整行反而齐了。
     上一轮为「图标键」加的那两条透明 min-height 已删除（就是它们制造的空白）。 */
  @media (max-width: 767px) and (pointer: coarse) {
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) [class*="_add"] {
      width: 30px !important;
      min-width: 30px !important;
      height: 30px !important;
      min-height: 30px !important;
    }
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] > [class*="_primary"],
    [class*="_trailing"] > [class*="_primary"] {
      /* 宿主 .uV2eYG_primary 自带 transform: translateY(-2px)（给 34px 主键做光学对齐）。
         这里归零，尺寸与圆角交由酒馆样式与皮肤控制。 */
      transform: none !important;
    }
    /* 图标统一 18px（加号）；发送主键图标保持宿主 16px。 */
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) [class*="_add"] svg {
      width: 18px !important;
      height: 18px !important;
    }
    /* 无底图标键：权限 / 模型 chip / 语音，图标一律 18px（宿主：权限 14 / 模型 16 /
       语音本来就是 18）。**两种形状都要写**：权限把图标包在 _triggerIcon 包装里
       （iWlSmW_triggerIcon > svg），模型的 triggerIcon 直接挂在 svg 自己身上
       （ModelSelect 的 IconDataOutlineRegular 带 className=triggerIcon）—— 只写
       「… _triggerIcon svg」时模型那颗静默不中（四轮真机复测墨迹 55 → 56 设备px）。
       上限 18：再大就会压到 ⌄ 的节距（图标与 chevron 之间只有 ~2px）。 */
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] [class*="_triggerIcon"],
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] [class*="_triggerIcon"] svg,
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [class*="_triggerIcon"],
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] button[class*="_trigger"]:not([aria-haspopup]) svg {
      width: 18px !important;
      height: 18px !important;
    }
    /* ===== 功能键颜色统一（2026-10-20 五轮）=====
       店主：「功能键有部分是加黑加深的，有部分是灰色的，颜色不协调」。
       真机取色（设备像素，按最暗的实心像素）：
         · 加号 #07080c、📎 #08070c、语音 #08080a —— 近黑（label-primary）；
         · 权限 ⚠ #5a5c60、模型图标 #595c62 —— 灰（label-secondary）；
         · 两个 ⌄ #a6aaab —— 更浅一档（label-caption），宿主自己给 ⌄ 的层级。
       三种来源：加号是宿主 .uV2eYG_add 的 color:label-primary；📎 是我们的按钮
       color: inherit（吃到卡片正文色）；语音键没写 color 所以继承；
       权限/模型是宿主写死的 label-secondary。手机上把整行图标统一到
       **label-secondary**（与占多数的权限/模型/环一致，⌄ 仍留 caption 层级），
       发送键保持蓝色主色不动。只作用于手机档：平板/桌面保留宿主原本的分层。
       语音键不能靠「:not([aria-haspopup])」认：语音不可用时宿主会临时给它
       aria-haspopup="dialog"（打开安装引导），那一刻颜色就会漏掉、又变回黑的。
       改用它的锚点包装 _triggerAnchor > button。
       想反过来走深色的话，把这五条里的 token 换成 --dsw-alias-label-primary 即可。 */
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) [class*="_add"],
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] [class*="_triggerAnchor"] > button,
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_tools"] > [class*="_modes"] [class*="_trigger"],
    [data-phase] [class*="_card"]:has(textarea, [data-composer-input]) [class*="_row"]:has([class*="_trailing"]) > [class*="_trailing"] > [class*="_root"] > [class*="_trigger"] {
      color: var(--dsw-alias-label-secondary) !important;
    }
  }
}
`;

// tavern-plugin/packages/dsh-web-mobile/src/client/styles/compat.css.ts
var COMPAT_CSS = `@media (max-width: 1023px) and (pointer: coarse) {
  /* ---------- settings sheet ---------- */
  [aria-modal="true"] details[class*="_customized"]:not([open]) > [class*="_customizedBody"] {
    display: none !important;
  }
  [role="dialog"][aria-modal="true"] [class*="_footer"] {
    flex-wrap: wrap !important;
  }
  [role="dialog"][aria-modal="true"] [class*="_footer"] button[class*="_button"] {
    white-space: nowrap !important;
  }
  [aria-modal="true"] [class*="_cubeRow"] > * {
    border: 1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, .12)) !important;
  }

  /* ---------- drawer footer ---------- */
  [data-mobile-nav="frame"] [class*="_footerActions"] {
    flex-wrap: wrap !important;
    gap: 6px !important;
  }

  /* ---------- agent preset 模式选择菜单：手机端紧凑底部弹层 ---------- */
  [role="menu"]:has([class*="cubgiG_item"]) {
    top: auto !important;
    left: 50% !important;
    right: auto !important;
    bottom: 12px !important;
    transform: translateX(-50%) !important;
    width: min(100% - 24px, 360px) !important;
    max-width: 360px !important;
    max-height: min(55dvh, 440px) !important;
    padding: 30px 6px 10px !important;
    border-radius: 16px !important;
  }
  [role="menu"]:has([class*="cubgiG_item"])::before {
    content: '';
    position: absolute;
    top: 10px;
    left: 50%;
    transform: translateX(-50%);
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: var(--dsw-alias-border-l2, rgba(0, 0, 0, .22)) !important;
    pointer-events: none;
  }
  [role="menu"]:has([class*="cubgiG_item"]) [class*="_viewport_"] {
    scrollbar-width: thin !important;
    scrollbar-color: var(--dsw-alias-label-tertiary, rgba(0, 0, 0, .3)) transparent !important;
  }
  [role="menu"]:has([class*="cubgiG_item"]) [class*="_viewport_"]::-webkit-scrollbar {
    width: 4px !important;
  }
  [role="menu"]:has([class*="cubgiG_item"]) [class*="_viewport_"]::-webkit-scrollbar-thumb {
    background: var(--dsw-alias-label-tertiary, rgba(0, 0, 0, .3)) !important;
    border-radius: 999px !important;
  }
  [role="menu"]:has([class*="cubgiG_item"]) [class*="_viewport_"]::-webkit-scrollbar-track {
    background: transparent !important;
  }
  [aria-modal="true"] [class*="tabSearchRow"] {
    padding: 2px 4px 16px !important;
  }

  /* ---------- File share (effects/file-share.ts) ---------- */
  [data-files-body] li[data-files-entry="file"]:has(> [data-mobile-nav="file-share-row"]) {
    display: flex;
    align-items: center;
  }
  [data-files-body] li[data-files-entry="file"]:has(> [data-mobile-nav="file-share-row"]) > button:first-child {
    flex: 1 1 auto;
    min-width: 0;
  }
  [data-mobile-nav="file-share-row"],
  [data-mobile-nav="file-share-preview"] {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: 0;
    border-radius: var(--dsw-radius-sm, 6px);
    background: transparent;
    color: var(--dsw-alias-label-tertiary, currentColor);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  [data-mobile-nav="file-share-row"] {
    width: 36px;
    height: 32px;
    /* 44px 触控热区（2026-12）：视觉尺寸保持 36×32，用 ::after 外扩拿到 44×44。
       不用 min-width/min-height —— 那会把按钮本身撑大，行高跟着变。 */
    position: relative;
  }
  [data-mobile-nav="file-share-row"]::after,
  [data-mobile-nav="file-share-preview"]::after {
    content: '';
    position: absolute;
    inset: -6px;
  }
  [data-mobile-nav="file-share-preview"] {
    width: 32px;
    height: 32px;
    position: relative;
    color: var(--dsw-alias-label-secondary, currentColor);
  }
  [data-mobile-nav="file-share-row"] svg,
  [data-mobile-nav="file-share-preview"] svg {
    width: 16px;
    height: 16px;
  }
  [data-mobile-nav="file-share-row"]:active,
  [data-mobile-nav="file-share-preview"]:active {
    background: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.16));
  }
  [data-mobile-nav="file-share-row"]:focus-visible,
  [data-mobile-nav="file-share-preview"]:focus-visible {
    outline: 2px solid var(--dsw-alias-border-focus, #4d6bfe);
    outline-offset: -2px;
  }
  [data-mobile-nav="file-share-row"][aria-busy="true"],
  [data-mobile-nav="file-share-preview"][aria-busy="true"] {
    opacity: 0.45;
    cursor: progress;
  }
  [data-mobile-nav="file-share-toast"] {
    position: fixed;
    left: 50%;
    bottom: calc(24px + var(--dsha-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)));
    z-index: var(--dsh-z-mobile-modal, 1500);
    max-width: min(90vw, 420px);
    padding: 8px 14px;
    border-radius: 10px;
    background: rgba(28, 28, 30, 0.92);
    color: #fff;
    font-size: 13px;
    line-height: 1.45;
    transform: translateX(-50%);
    pointer-events: none;
  }
}

/* ---------- session inspector & statistics table ---------- */
@media (max-width: 1023px) and (pointer: coarse) {
  [class*="GTtnTq_root"] [class*="_disclosure"][aria-expanded] {
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    width: 22px !important;
    height: 22px !important;
    font-size: 15px !important;
    line-height: 1 !important;
    /* 44px 触控热区（2026-12）：视觉仍是 22×22 的三角，命中区由 ::after 外扩
       拿到 44×44。改盒尺寸会把宿主表格行撑高，所以走伪元素。 */
    position: relative;
  }
  [class*="GTtnTq_root"] [class*="_disclosure"][aria-expanded]::after {
    content: '';
    position: absolute;
    inset: -11px;
  }
  [class*="GTtnTq_objectTree"] details > summary::marker {
    font-size: 15px !important;
  }
  [class*="GTtnTq_modeSelector"] {
    font-size: 13px !important;
    padding: 4px 6px !important;
    min-height: 32px !important;
    position: relative;
  }
  [class*="GTtnTq_modeSelector"]::after {
    content: '';
    position: absolute;
    inset: -6px;
  }
  [class*="GTtnTq_table"] {
    border-collapse: separate !important;
    border-spacing: 0 !important;
  }
  [class*="GTtnTq_table"] [class*="GTtnTq_sticky"] {
    will-change: transform !important;
  }
  [class*="OiOZ0a_table"] {
    min-width: 1440px;
  }
}
`;

// tavern-plugin/packages/dsh-web-mobile/src/client/styles/misc.css.ts
var MISC_CSS = `@media (max-width: 1023px) and (pointer: coarse) {
  /* ---------- hero composer on mobile ----------
     The official hero card carries a 2-line textarea plus a tall tool row,
     which reads oversized on a phone. Tighten the empty-state rhythm: keep
     the official centered hero, shrink the textarea line box, slim the card
     padding and the tool row, and close the gap under the headline. */

  [data-phase="hero"] [class*="_card"]:has(textarea, [data-composer-input]) {
    gap: 8px !important;
  }
  /* Composer stacks carrying the git branch chip must keep compat.css's 44px
     chip clearance: that rule sets padding-top: 44px on the composer card of
     any stack that contains the absolutely-positioned chip anchor (A′, #105:
     the chip stays in the dock subtree and is re-anchored to the stack, so
     the exclusion moved from the card level to this stack-level :not(:has())
     — a card-level :has() could never match anymore). Chip geometry: top
     corner +12 + 28px chip — the chip grew 24→28px, so the clearance grew
     40→44px to keep the same ~4px breathing gap (2026-09-06). This compact
     override used to stomp the clearance back to 6px with the same
     specificity (this sheet loads after compat), so on the hero empty state
     the chip painted over the input line (2026-09-06). Excluding
     chip-bearing stacks restores the clearance; the textarea collapse below
     still applies to them. */
  [data-phase="hero"] [class*="_composerStack"]:not(:has([data-gitgraph-chip-anchor])) [class*="_card"]:has(textarea, [data-composer-input]) {
    padding-top: 6px !important;
  }
  /* The official composer autosizes the textarea and writes an inline
     height (2 lines on the hero empty state) on the textarea's scroll/grow
     wrappers. :placeholder-shown lets us collapse the EMPTY state to one
     line with !important; as soon as the user types, the pseudo-class no
     longer matches and the autosizer's inline height takes over again — so
     multi-line growth keeps working. */
  [data-phase="hero"] textarea:placeholder-shown {
    height: 28px !important;
  }
  [data-phase="hero"] [class*="_card"]:has(textarea:placeholder-shown) > [class*="_scroll"],
  [data-phase="hero"] [class*="_card"]:has(textarea:placeholder-shown) [class*="_grow"] {
    height: 28px !important;
  }
  /* The one-line collapse above is deliberately NOT mirrored onto the Lexical
     generation (0.1.2+), even though it signals its empty state with the
     separate [data-composer-placeholder] node. That host pins the hero input
     itself — hero-scoped min-height: 52px, because its hero hint wraps to two
     lines — and a min-height floor beats an outer height: the 28px wrappers of
     2026-09-05 only shrank the scrollport under a 52px input, i.e. overflow-y
     auto with scrollHeight 52 against clientHeight 28 → scrollbar plus a
     clipped first input line and hint line (phone report 2026-09-14, probe
     scripts/probes/hero-composer-clip-probe.mjs). The textarea generation this
     collapse was written for has no such floor — its input is a transparent
     height:100% layer over the wrappers — so it still collapses there. */
  [data-phase="hero"] [class*="_card"]:has(textarea, [data-composer-input]) > [class*="_row"] {
    padding-top: 2px !important;
  }
  [data-phase="hero"] [class*="_headline"] {
    line-height: 1.15 !important;
    margin-bottom: 0 !important;
  }
  [data-phase="hero"] [class*="_stack"] {
    gap: 0 !important;
  }

  /* ---------- ask question composer (ask_user_question): kill iOS Safari
      input-focus auto-zoom ----------
      Safari on iPhone enlarges the whole viewport when a focused <input> /
      <textarea> computes font-size < 16px, and only reverts on blur. The ask
      dialog is a modal composer takeover, so taps outside never blur the
      field and the magnification persists until the field loses focus
      (e.g. the dialog is dismissed). On 0.2.2 the ask composer's answer
      field is a single .fieldInput (it replaced the older .customInput /
      .customTextarea pair) and inherits the card's 14px (ui-user-questions
      QuestionComposer.module.css). Raise them to 16px on iOS only, where the
      zoom can actually happen: on Android and desktop there is nothing to
      suppress, so they keep the compact size they were designed with
      (2026-09-16, audit D-1 option A; the iOS WebKit floor below covers these
      fields too, this rule keeps the requirement stated where it applies).
      Scoped to the ask
      composer's stable [data-question-key] root (AGENTS.md: scope hashed-class
      selectors to the owning region, prefer stable data-* markers); the
      class-name suffix match follows the plugin's established harness
      CSS-module convention (verified against the live app: generated names
      end with the original local name, e.g. uV2eYG_input / bhn1Oq_searchInput). */
  html[data-mobile-nav-ios] [data-question-key] [class*="Mbwy4a_fieldInput"] {
    font-size: 16px !important;
  }

  /* ---------- iOS WebKit: hold every text field at >=16px so Safari never
      focus-zooms the viewport (#45) ----------
      Report (iPhone 15 Pro Max): the page magnifies as soon as a field takes
      focus, sometimes also when switching sessions (the host composer mounts
      with autoFocus), and it stays magnified until the app is closed and
      reopened or rotated landscape->portrait.
      Mechanism: iOS Safari enlarges the visual viewport whenever a focused
      input / textarea computes below 16px, and it only zooms back out on
      blur — a chat shell keeps the composer focused, so the zoom has no
      moment to revert; before this fix the root touch-action also withheld
      pinch-zoom, so the user could not pull it back out either (see
      layout.css.ts). maximum-scale=1 in the viewport meta is NOT the fix:
      iOS 10+ ignores it for user pinch zoom while other engines honor it, so
      writing it would only take zoom away from Android. Raising the fields is
      the fix that stays inside the standard.
      Gated on html[data-mobile-nav-ios] (phone-chrome.ts detectIosWebKit)
      because only WebKit on iOS zooms on focus: Android and desktop keep the
      compact 13px search boxes they were designed with. The floor covers
      every text-entry field on the page, including the ones portalled
      outside the frame (settings dialogs, the market sheet, third-party
      panels) — a phone can reach all of them. Button-like and widget inputs
      are excluded (nothing to type, no keyboard), and select is left alone on
      purpose: it would break the composer's 28px access-mode control, and a
      native picker overlays the screen instead of leaving a zoomed page
      behind. The composer's mirror / backdrop layers ride along with the
      textarea: they measure the autosize height and paint the highlight, so
      all three must share one font-size or the caret drifts off the text
      (they inherit 16px from the host card today — the rule locks that in on
      hosts whose composer ships smaller).
      The contenteditable branch is the forward-looking one: dsh
      0.1.2-rc.1 replaces the composer textarea with a Lexical
      contenteditable whose card reads font-size:
      var(--dsh-content-font-size, 14px), i.e. 14px by default — squarely in
      the zoom-triggering range. Match the attribute rather than the value
      "true" (Lexical writes "true", other hosts use plaintext-only or the
      bare attribute) and exclude contenteditable="false", which Lexical puts
      on decorator nodes inside the editor. */
  html[data-mobile-nav-ios] textarea,
  html[data-mobile-nav-ios] [contenteditable]:not([contenteditable="false"]),
  html[data-mobile-nav-ios] [data-input-mirror],
  html[data-mobile-nav-ios] [data-input-backdrop],
  html[data-mobile-nav-ios] input:not([type="button"]):not([type="checkbox"]):not([type="color"]):not([type="file"]):not([type="hidden"]):not([type="image"]):not([type="radio"]):not([type="range"]):not([type="reset"]):not([type="submit"]) {
    font-size: 16px !important;
  }

  /* ---------- drawer session tree: skip off-screen rendering ----------
     The drawer mounts ~389 nodes at once (the open gesture early-commits
     the host state while the drawer is still off-screen), and during
     streaming every token commit re-lays-out tree rows that are not even
     visible. content-visibility: auto lets the engine skip layout and
     paint of the session tree while it is outside the viewport (the arm
     moment of the open gesture) and of off-screen rows when the drawer is
     open on a long conversation. contain-intrinsic-size keeps the scroll
     geometry stable while rows are skipped. Scoped to the drawer tree via
     the frame marker + first child so the explorer sheet tree (a different
     subtree) is not affected. Measured with CDP Tracing on an empty
     conversation at 1x CPU (2026-08-29): biggest script task 104 -> 66ms,
     max rAF gap 167 -> 33ms; the benefit scales with conversation length.
     Desktop untouched (this block lives inside the max-width: 1023px
     media query). */
  [data-mobile-nav="frame"] > [class*="_sidebarCol"] [role="tree"] {
    content-visibility: auto;
    contain-intrinsic-size: auto 600px;
  }

  /* ---------- text selection stays inside content (B1, 2026-10-04) ----------
     Report (Android): long-press a word in an AI reply, drag the selection
     handle up over the session header, and the selection jumps to "select
     all" instead of extending through the message list. Mechanism: the
     header and the composer card are ordinary selectable boxes; the header
     sits BEFORE the scrollport in DOM order (header, then
     [data-conversation-scroll]) and the drawer earlier still (frame first
     child, parked off-screen at -110%). A selection extent whose hit point
     resolves into that chrome lands IN the chrome, so the highlighted range
     covers the header and app shell on top of the messages - on a phone it
     reads as the whole page. With the chrome unselectable the extent snaps
     to the nearest message text instead (headless drag-select 390x844
     touch-emulated, message -> header: focus node went from the header
     title span to a message <p>; message -> composer row: from the Send
     button to a message <p>; the scrollport kept auto-scrolling in both).
     Layout is untouched: this only sets user-select.
     Kept selectable: the message flow (outside every rule below) and the
     composer editing surface, which is re-enabled explicitly - auto would
     inherit none from the card, and an unselectable contenteditable cannot
     host a caret or a paste on WebKit. Dialogs and text fields portalled
     into the drawer DOM (settings sheet) are re-enabled the same way, so
     their values stay copyable. Scope: the conversation header is the host
     header inside the [data-phase] root, anchored to the HOST HEADER CLASS
     (header.wSkVaW_header) rather than to a bare header - a bare header also
     hits every other <header> under [data-phase], and the ask-question card
     (dsh-client-ui-user-questions QuestionComposer) renders its own
     <header class="Mbwy4a_header"> in composerSeat with the question text
     as the heading. A bare header made that text unselectable, so the
     question could not be long-press-copied (2026-10-20, same anchor rule
     as the layout.css.ts header block; the dock above the input card is
     reply content and must stay copyable). The anchor stays the DESCENDANT
     form on purpose: 0.2.0-rc.2 (live-host probe 2026-10-07) renders an
     unclassed wrapper <div> between .wSkVaW_root[data-phase] and
     <header class="wSkVaW_header">, so the child-combinator form this rule
     used to carry matched 0 elements - the title bar kept user-select:auto
     and a drag-select up over it still ended in the header title span (4391
     selected chars, opening with the title / mode / tab labels). On the
     composer side only the input card ([data-composer-card], host marker
     since 0.1.2) and the plugin stats row. */
  [data-mobile-nav="frame"] > [class*="_sidebarCol"],
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]),
  [data-mobile-nav="frame"] [data-composer-card],
  [data-mobile-nav="stats"],
  [data-mobile-nav="fab"],
  [data-mobile-nav="hit"] {
    -webkit-user-select: none !important;
    user-select: none !important;
  }
  [data-mobile-nav="frame"] [data-composer-input],
  [data-mobile-nav="frame"] [data-composer-card] textarea,
  [data-mobile-nav="frame"] > [class*="_sidebarCol"] [role="dialog"],
  [data-mobile-nav="frame"] > [class*="_sidebarCol"] input,
  [data-mobile-nav="frame"] > [class*="_sidebarCol"] textarea,
  [data-mobile-nav="frame"] [data-phase] header:has([class*="_headerLeading"]) input {
    -webkit-user-select: text !important;
    user-select: text !important;
  }
}

/* ---------- tablet / wide mobile: keep sheets from becoming full-width ----------
   Below 768px the near-full-width sheets are the right call for a phone.
   On wider but still sub-desktop viewports (foldables, tablet portrait,
   desktop-mode tall windows) the same full-bleed sheet leaves content
   clustered at the left edge with a large dead zone on the right. Cap and
   center the modal sheets instead. */
@media (min-width: 768px) and (max-width: 1023px) and (pointer: coarse) {
  /* Centered, never edge-to-edge — for the modal shapes below, not for every
     modal dialog. Covered: modals that are not sheet-shaped, plus sheet-shaped
     ones with neither a navigation element nor a directory picker. A modal
     that is sheet-shaped AND carries the directory picker is left out on
     purpose — layout.css.ts holds the dedicated rule for it. The settings
     sheet has a higher-specificity full-width rule above, so repeat its
     selector here to win; the generic export/other-modal rule is covered by
     the second selector. */
  [aria-modal="true"]:has(> :first-child > :last-child > button):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])),
  [aria-modal="true"]:not(:has(> :first-child > :last-child > button)) {
    left: 0 !important;
    right: 0 !important;
    margin-left: auto !important;
    margin-right: auto !important;
    width: min(calc(100vw - 32px), 720px) !important;
    max-width: min(calc(100vw - 32px), 720px) !important;
  }

  /* Settings sections (e.g. Agent presets) often carry a desktop max-width
     (720px) that leaves a dead strip on the right once the sheet is capped to
     the same width; let them fill the sheet body instead. */
  [aria-modal="true"] [class*="_section"] {
    width: 100% !important;
    max-width: none !important;
  }
}

/* ---------- desktop / non-touch: the mobile controls must never appear ----------
   Exact complement of the mobile query "(max-width: 1023px) and (pointer:
   coarse)" as a comma list (NOT A or NOT B): any viewport ≥1024px, plus any
   narrow viewport whose primary pointer is a mouse (fine) or absent (none).
   The pointer terms are what keep the header Files button off narrow desktop
   windows — the slot renders the buttons at every width, so before this the
   only guard was the width term (2026-08-30 PC leak: split windows and OS
   display scaling dropped the CSS viewport below 1024px and armed the whole
   mobile shell on desktop).

   The session-delete trio (menu item + confirm/error dialog) is the ONE
   deliberate exception: its effect arms on TOUCH_QUERY (pointer: coarse at
   every width — large tablets in landscape), so it lives in the pointer-only
   block below instead of this width arm. */

@media (min-width: 1024px), (pointer: fine), (pointer: none) {
  [data-mobile-nav="toggle"],
  [data-mobile-nav="files"],
  [data-mobile-nav="fab"],
  [data-mobile-nav="hit"],
  [data-mobile-nav="preview-full-toggle"],
  [data-mobile-nav="question-expand"],
  [data-mobile-nav="chat-jump"] {
    display: none !important;
  }
}

/* 宽屏触屏（≥1024，壳不生效）同样没有 hover：会话行的 ⋯ 必须常显。
   宿主只在 :hover / menuOpen 时显示 _rowActions（dsh-client-ui-workspace），
   而这一档没有移动壳的帧内规则兜底（手机档那条在 layout.css 的 frame 作用域里），
   于是触屏平板点不到重命名 / 分叉 / 归档 / 删除 —— 只按指针门挂上同一条可见性
   规则，不动行内布局（标题仍是 flex:1 + min-width:0 自己让位）。
   与 session-delete 三件套同一门控口径：粗指针在任何宽度都成立。 */
@media (min-width: 1024px) and (pointer: coarse) {
  [class*="sessionRow"] [class*="_rowActions"] {
    display: inline-flex !important;
  }

  /* ①′ 触屏平板的行内热区（2026-10-29 实测：会话行 32px 高、行距 34，
     行内操作按钮只有 16×16、彼此相隔 31px —— 手指点不中，也点不准）。
     做法：行抬到 44px（宿主没有行高约束，标题仍 flex:1 自己省略），
     按钮盒 40×40、间距 4px（盒间净空 0、不重叠），图标本身仍是 16px 不放大。
     40 而不是 44：三个按钮 + 净空在 256px 侧栏里已经占掉 128px，
     再宽就把标题挤到 100px 以下；44 需要侧栏加宽，是产品取舍，不在本轮。 */
  [class*="sessionRow"] {
    min-height: 44px !important;
  }
  [class*="sessionRow"] [class*="_rowActions"] {
    gap: 4px !important;
  }
  [class*="sessionRow"] [class*="_rowActions"] button,
  [class*="sessionRow"] [class*="_rowActions"] [role="button"] {
    width: 40px !important;
    height: 40px !important;
    min-width: 40px !important;
    min-height: 40px !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    padding: 0 !important;
    border-radius: 10px;
  }

  /* @patch
     id: wide-touch-session-shortcuts
     for: dsh-client-ui-workspace 的会话行 _rowActions 与归档 / 置顶快捷按钮
     why: 宽屏触屏常显三颗 40px 按钮挤压标题；沿用手机档 #154 的精确标签收进 ⋯ 菜单（#255）
     until: 宿主自带触屏快捷按钮收起规则，或会话行提供独立的操作区布局契约，届时删本块
     test: tests/dsha-session-interaction.test.ts
  */
  [class*="sessionRow"] [class*="_rowActions"] :is([aria-label="归档会话"], [aria-label="取消归档"], [aria-label="置顶会话"], [aria-label="取消置顶"], [aria-label="Archive session"], [aria-label="Unarchive session"], [aria-label="Pin session"], [aria-label="Unpin session"]) {
    display: none !important;
  }

  /* ① 隐藏「更多视图」⋯（owner 2026-10-29）：这一档页签全放得下，宿主折进菜单的只有
     插件市场的「浏览 / 创建」，对触屏平板无用；而平板没有壳的帧内规则，按钮会漏出来，
     所以只藏按钮与锚点。**手机档相反、不能藏**：宿主按宽度折页签，⋯ 是放不下的第三方
     conversation.view 的唯一入口（手机档那条隐藏规则 2026-11-07 已删，页签行单行排，
     见 layout.css 手机档）。 */
  header [class*="viewsMore"],
  header [class*="viewsMoreAnchor"] {
    display: none !important;
  }

  /* ② 设置弹层改成手机档的「顶边贴齐、整宽、内容高」sheet（owner 2026-10-29：
     「手机端和设置界面是分开的，平板还是原生，也改造成手机一样」）。
     原生的 800×800 居中模态在平板上离拇指太远；手机档的几何在 layout.css 的
     移动块里（同一条家族谓词），这里只按粗指针补同样的几何与横向页签导航，
     不动内容列。谓词与手机档完全一致：首孩子末孩子里有 button、且不是导航树 /
     目录选择器 / 快捷键弹层。 */
  [aria-modal="true"]:has(> :first-child > :last-child > button):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) {
    position: absolute !important;
    left: 8px !important;
    top: calc(var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)) + 12px) !important;
    width: calc(100vw - 16px) !important;
    max-width: calc(100vw - 16px) !important;
    height: auto;
    max-height: calc(100dvh - 24px - var(--dsha-safe-area-inset-top, env(safe-area-inset-top, 0px)));
    flex-direction: column !important;
    border-radius: 14px !important;
  }
  /* ②″ 内容列可收缩（#259 ①，横屏设置拖不动、下半截被裁）：上面把 panel 改成纵向 flex 后，
     内容列这个 flex item 的 min-height 默认 auto，不会缩到 panel 的 max-height 以下，
     于是宿主内层 options（flex:1; min-height:0; overflow-y:auto）永远拿不到受限高度，
     超出部分被 panel 的 overflow:hidden 裁掉。与手机档（layout.css 设置 sheet 内容列）同形。
     max-height 仍用 100dvh：平板档不跑 syncStableViewportHeight，没有 --dsh-web-mobile-vh 可用；
     sheet 顶边贴齐，键盘弹起时 dvh 变矮只是让内容区多滚一截，不会把 sheet 推走。 */
  [aria-modal="true"]:has(> :first-child > :last-child > button):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :last-child {
    flex: 1 1 auto;
    min-height: 0;
  }
  [aria-modal="true"]:has(> :first-child > :last-child > button):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child {
    width: 100%;
    flex-direction: row !important;
    align-items: center;
    gap: 6px;
    padding: 10px 12px 8px;
  }
  /* 手机档隐藏的是导航标题（整宽 sheet 上冗余）；横排后页签独占一行。 */
  [aria-modal="true"]:has(> :first-child > :last-child > button):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child > :first-child {
    display: none !important;
  }
  [aria-modal="true"]:has(> :first-child > :last-child > button):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navList"] {
    flex: 1 1 auto;
    min-width: 0;
    flex-direction: row !important;
    flex-wrap: wrap !important;
    overflow: visible !important;
    gap: 6px;
    margin-right: 42px;
  }
  [aria-modal="true"]:has(> :first-child > :last-child > button):not(:has([role="navigation"])):not(:has([class*="ZuhsRW"])):not([data-shortcut-modal="shortcuts"]) > :first-child [class*="_navCell"] {
    flex: 0 0 auto !important;
    white-space: nowrap !important;
    padding: 6px 8px !important;
    gap: 6px !important;
    font-size: 13px !important;
    justify-content: flex-start !important;
  }
  /* ②′ 平板标题行布局（owner 2026-10-29 团队投票：其余功能居中）。
     宿主把标题、预设、Agent Team / 子智能体 / 后台任务都塞在 titleCluster 的
     headerActions 里，从左一个接一个排；平板宽屏上它们全挤在标题后面。
     这里把「预设」用 order 提到最前（留在标题旁），其余状态入口用一对对称的
     margin:auto 居中 —— 对称 margin 的好处是：后台任务 chip 出现/消失时，
     整组的**中心点不动**，只有两翼伸缩，不会像左对齐那样把标题区推来推去。
     只作用于 ≥1024 + 粗指针（平板原生布局档），≤1023 的壳与桌面都不命中。 */
  [class*="titleCluster"] [class*="headerActions"] {
    flex: 1 1 auto !important;
  }
  [class*="titleCluster"] [class*="headerActions"] [class*="SVAs4q_label"] {
    order: -1 !important;
  }
  [class*="titleCluster"] [class*="headerActions"] [class*="VoX2oq_root"] {
    margin-left: auto !important;
  }
  [class*="titleCluster"] [class*="headerActions"] > div > :last-child {
    margin-right: auto !important;
  }

  /* （2026-11-06 审计 D4）这里原本是两条 0.1.x 的设置工具栏规则，锚在
     「面板末子 > _header」上。0.2.2 的 aria-modal 面板子节点顺序是
     navTitle → nav → header → options —— 末子是 options，这条链 0 命中
     （layout.css 的同批清理早已删掉同一串）。现行做法见 layout.css 的
     settings.action 隐藏与「关闭键热区」两条，手机与平板共用。 */
}

/* 抽屉打开时，「更多」菜单（宿主 PanelMoreMenu，align=start、宽 288）从锚点
   左缘起算会越过 min(88vw,280px) 的抽屉右缘。把菜单钉在抽屉内：左缘 8px、
   宽度跟着抽屉算，右侧留 8px。 */
@media (max-width: 1023px) and (pointer: coarse) {
  body[data-mobile-nav-drawer-open] [class*="moreMenu"] {
    left: 8px !important;
    right: auto !important;
    max-width: calc(min(88vw, 280px) - 16px) !important;
  }
}

/* 抽屉品牌行「下载」菜单：视觉与宿主 Menu 对齐（Menu.module.css / MenuSurface）：
   4px 内边距、radius-lg 表面、elevation-prominent 阴影、34px 行高、13px 字、
   6px 图标间距；行高与「更多」菜单完全一致。 */
[data-mobile-nav="session-log-menu"] {
  position: fixed;
  z-index: var(--dsh-z-mobile-overlay, 1400);
  box-sizing: border-box;
  min-width: 200px;
  max-width: calc(100vw - 24px);
  padding: 4px;
  border: 0;
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-menu-surface-fill, var(--dsw-alias-bg-elevated, #fff));
  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(20px));
  /* 与宿主 Menu.module.css 同款：prominent 阴影的第一段是 0.5px 描边环，
     颜色取自 --dsw-elevation-stroke-color；不声明它会落成黑色，就是用户看到的黑边。 */
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);
  box-shadow: var(--dsw-elevation-prominent, 0 3px 8px rgba(0, 0, 0, .04), 0 0 20px rgba(0, 0, 0, .05));
}
[data-mobile-nav="session-log-menu"] [role="menuitem"] {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 34px;
  padding: 6px 8px;
  border: 0;
  border-radius: var(--dsw-radius-md, 8px);
  background: transparent;
  color: var(--dsw-alias-label-primary, #141414);
  font: inherit;
  font-size: 13px;
  line-height: 20px;
  text-align: left;
  -webkit-tap-highlight-color: transparent;
}
[data-mobile-nav="session-log-menu"] [role="menuitem"] svg {
  flex: none;
  color: var(--dsw-alias-label-secondary, inherit);
}
[data-mobile-nav="session-log-menu"] [role="menuitem"]:hover:not(:disabled),
[data-mobile-nav="session-log-menu"] [role="menuitem"]:active:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, .06));
}
[data-mobile-nav="session-log-menu"] [role="menuitem"]:disabled {
  opacity: .45;
}


/* 头部顶部留白：自适应（2026-11-05 店主定）。顶部只认外壳的
   padding-top: env(safe-area-inset-top)（layout.css 的 frame 规则）：有刘海/状态栏 inset 的
   全屏 WebView、PWA、iOS Safari 由系统给出真实 inset，非全屏容器 inset 为 0、header 贴视口顶。
   以前按一台机器量出来的 -8 / -12 / -16 负上移（及 max(-12px, -inset) 夹取）全部撤掉：
   它在 inset 为 0 的容器里是 0，在 inset 真实的设备上却会把标题拉进状态栏。 */

/* 原生温控轻量降载态：设备达到温热以上时关闭高耗 GPU 模糊并收紧过渡动画。 */
html[data-dsh-thermal="light"] *,
html[data-dsh-thermal="light"] *::before,
html[data-dsh-thermal="light"] *::after {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  scroll-behavior: auto !important;
}

/* 原生 APK WebView 默认关闭高耗 GPU 模糊（覆盖 DSH 0.3 primitives/dockkit 等新增 blur 层），
   避免常温下弹层/抽屉/遮罩逐帧重采样背景导致掉帧；同时为抽屉菜单提供不透明底色兜底。 */
html[data-dsh-native-webview="1"] *,
html[data-dsh-native-webview="1"] *::before,
html[data-dsh-native-webview="1"] *::after {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
html[data-dsh-native-webview="1"] [data-mobile-nav="session-log-menu"] {
  background: var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-base, #fff));
}
/* APK 长按操作菜单由酒馆/宿主控件自行接管；聊天正文（DSH 消息流与酒馆助手正文）和代码必须能长按选字复制，
   界面 chrome、按钮与楼号等控件继续禁选。编辑区保留系统选字和粘贴。
   排除名单里的内容连同子元素按各自的样式选字；:where 不抬高这条规则的优先级。 */
html[data-dsh-native-webview="1"] body :not(input, textarea, [contenteditable], [contenteditable] *,
  :where(.dsh-tavern-error-message, .dsh-tavern-error-raw, .dsh-tavern-image-plan dd, .dsh-wbl-preview-text),
  :where(.dsh-tavern-error-message, .dsh-tavern-error-raw, .dsh-tavern-image-plan dd, .dsh-wbl-preview-text) *) {
  user-select: none;
}
html[data-dsh-native-webview="1"] body :is(input, textarea, [contenteditable]:not([contenteditable="false"])) {
  user-select: text;
}
/* 只放开实际正文和代码，消息流/助手外壳、楼号、工具条等界面 chrome 仍由上面的规则禁选。 */
html[data-dsh-native-webview="1"] body :is([data-chat-flow], .dsh-tavern-assistant) :is(
  [data-message-bubble],
  [data-text-interaction-source],
  [class*="_markdown"],
  .markdown,
  .dsh-tavern-colored-markdown,
  .dsh-tavern-user-bubble,
  .dsh-tavern-story-body:not(.dsh-tavern-story-regen-placeholder, .dsh-tavern-story-empty, .dsh-tavern-story-error),
  .fork-bubble-text,
  .fork-bubble-line,
  .fork-stage-markdown,
  .mes_text,
  p, pre, code, blockquote, table, th, td, ul, ol, li, dl, dt, dd,
  h1, h2, h3, h4, h5, h6, figcaption
),
html[data-dsh-native-webview="1"] body :is([data-chat-flow], .dsh-tavern-assistant) :is(
  [data-message-bubble],
  [data-text-interaction-source],
  [class*="_markdown"],
  .markdown,
  .dsh-tavern-colored-markdown,
  .dsh-tavern-user-bubble,
  .dsh-tavern-story-body:not(.dsh-tavern-story-regen-placeholder, .dsh-tavern-story-empty, .dsh-tavern-story-error),
  .fork-bubble-text,
  .fork-bubble-line,
  .fork-stage-markdown,
  .mes_text,
  p, pre, code, blockquote, table, th, td, ul, ol, li, dl, dt, dd,
  h1, h2, h3, h4, h5, h6, figcaption
) * {
  user-select: text;
}
/* 正文里的按钮、展开/加载更早、代码工具栏（语言标签等）和楼号仍禁选；输入区不受影响，!important 压过上面的正文子元素规则。 */
html[data-dsh-native-webview="1"] body :is(
  button, summary, [role="button"], [role="tab"], [role="menuitem"], [data-disclosure-header], [data-hold-menu],
  [data-code-block-banner],
  .dsh-tavern-story-floor-head, .dsh-tavern-story-floor-no, .dsh-tavern-story-floor-tag
),
html[data-dsh-native-webview="1"] body :is(
  button, summary, [role="button"], [role="tab"], [role="menuitem"], [data-disclosure-header], [data-hold-menu],
  [data-code-block-banner],
  .dsh-tavern-story-floor-head, .dsh-tavern-story-floor-no, .dsh-tavern-story-floor-tag
) :not(input, textarea, [contenteditable], [contenteditable] *) {
  user-select: none !important;
}

/* 原生 APK 的版本检查与热更新完全由启动页负责，隐藏主界面侧栏底部的检查更新、更新源与离线安装包控件，
   仅保留版本号与宿主「设置」按钮同行展示。 */
html[data-dsh-native-webview="1"] .dsh-tavern-update-actions,
html[data-dsh-native-webview="1"] .dsh-tavern-update-source,
html[data-dsh-native-webview="1"] .dsh-tavern-update-button,
html[data-dsh-native-webview="1"] .dsh-tavern-update > .dsh-tavern-update-status[role="status"] {
  display: none !important;
}
html[data-dsh-native-webview="1"] .dsh-tavern-update-row {
  align-content: center !important;
}
html[data-dsh-native-webview="1"] .dsh-tavern-update-row > .dsh-tavern-update-identity {
  flex: 1 1 0% !important;
}
html[data-dsh-native-webview="1"] [data-sidebar-drawer]:not([data-sidebar-collapsed]) .dsh-tavern-update-row > .dsh-tavern-update-identity {
  text-align: right !important;
}
@media (max-width: 1023px) and (pointer: coarse) {
  html[data-dsh-native-webview="1"] .dsh-tavern-update-row > .dsh-tavern-update-identity {
    text-align: right !important;
  }
}

/* 横向滚动条动态边缘渐隐：只在有内容被遮挡的一侧柔和淡出，避免硬裁切。 */
[data-dsh-edge-fade="right"] {
  -webkit-mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 22px), transparent 100%);
  mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 22px), transparent 100%);
}
[data-dsh-edge-fade="left"] {
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 22px, #000 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 22px, #000 100%);
}
[data-dsh-edge-fade="both"] {
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 22px, #000 calc(100% - 22px), transparent 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 22px, #000 calc(100% - 22px), transparent 100%);
}

`;

// tavern-plugin/packages/dsh-web-mobile/src/client/styles/index.ts
var MOBILE_CSS = [BASE_CSS, LAYOUT_CSS, COMPAT_CSS, MISC_CSS].join("\n");

// tavern-plugin/packages/dsh-web-mobile/src/client/platform/breakpoints.ts
var MOBILE_QUERY = "(max-width: 1023px) and (pointer: coarse)";
var PHONE_DRAWER_QUERY = "(width < 768px) and (pointer: coarse)";
var PHONE_DRAWER_FRACTION = 0.8;
function installMobileEffect(ctx, label, install, query = MOBILE_QUERY) {
  ctx.effect(() => {
    const narrow = window.matchMedia(query);
    let cleanup;
    const arm = () => {
      cleanup?.();
      cleanup = narrow.matches ? install(narrow) : void 0;
    };
    arm();
    narrow.addEventListener("change", arm);
    return () => {
      narrow.removeEventListener("change", arm);
      cleanup?.();
    };
  }, label);
}

// tavern-plugin/packages/dsh-web-mobile/src/client/platform/device.ts
function detectIosWebKit(nav, supports) {
  if (supports !== null) {
    try {
      if (supports("(font: -apple-system-body) and (-webkit-touch-callout: none)")) return true;
    } catch {
    }
  }
  const ua = nav.userAgent;
  if (/iP(hone|ad|od)/.test(ua)) return true;
  return /Macintosh/.test(ua) && nav.maxTouchPoints > 1;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/header-metrics.ts
var HEADER_HEIGHT_VAR = "--mobile-nav-header-h";
var HEADER_SELECTOR = '[data-mobile-nav="frame"] [data-phase] header';
var observedHeader = null;
var headerObserver = null;
function publish(next) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (root.style.getPropertyValue(HEADER_HEIGHT_VAR) !== next) {
    root.style.setProperty(HEADER_HEIGHT_VAR, next);
  }
}
function measureHeaderHeight() {
  const frame = getFrame();
  const header = observedHeader;
  if (header === null || frame === null || !(header instanceof HTMLElement)) return "0px";
  return `${Math.round(Math.max(0, header.getBoundingClientRect().bottom - frame.getBoundingClientRect().top))}px`;
}
function publishGeometry() {
  publish(measureHeaderHeight());
}
function publishStructure() {
  const header = observedHeader;
  publish(header instanceof HTMLElement && header.offsetHeight === 0 ? "0px" : measureHeaderHeight());
}
function syncHeaderHeight() {
  if (typeof document === "undefined") return;
  const header = document.querySelector(HEADER_SELECTOR);
  if (header === observedHeader) {
    if (header !== null && typeof ResizeObserver === "undefined") publishGeometry();
    return;
  }
  headerObserver?.disconnect();
  observedHeader = header;
  if (header !== null && typeof ResizeObserver !== "undefined") {
    headerObserver = headerObserver ?? new ResizeObserver(() => {
      publishGeometry();
    });
    headerObserver.observe(header);
  }
  publishStructure();
}
function createHeaderMetricsTask() {
  return {
    name: "header-metrics",
    scopes: ["*"],
    ensure: () => {
      syncHeaderHeight();
    },
    dispose: () => {
      headerObserver?.disconnect();
      headerObserver = null;
      observedHeader = null;
      if (typeof document !== "undefined") {
        document.documentElement.style.removeProperty(HEADER_HEIGHT_VAR);
      }
    }
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/reconciler-core.ts
var TREE_MUTATION_SCOPE = "*";
var TEXT_MUTATION_SCOPE = "characterData";
function mutationDirtyKey(record) {
  if (record.type === "attributes") {
    return record.attributeName === null ? TREE_MUTATION_SCOPE : record.attributeName;
  }
  return record.type === "characterData" ? TEXT_MUTATION_SCOPE : TREE_MUTATION_SCOPE;
}
function createReconcilerCore(options) {
  const onError = options.onError ?? ((taskName, error, phase) => {
    console.error(
      `[dsh-web-mobile] reconciler task ${taskName}${phase === "dispose" ? " dispose" : ""} failed`,
      error
    );
  });
  const registered = /* @__PURE__ */ new Set();
  let active = null;
  let dirty = /* @__PURE__ */ new Set();
  let forceAll = false;
  let pending = null;
  const runEnsure = (task) => {
    try {
      task.ensure();
    } catch (error) {
      onError(task.name, error, "ensure");
    }
  };
  const runDispose = (task) => {
    try {
      task.dispose();
    } catch (error) {
      onError(task.name, error, "dispose");
    }
  };
  const flush = () => {
    if (pending !== null) {
      pending();
      pending = null;
    }
    if (active === null) {
      dirty.clear();
      forceAll = false;
      return;
    }
    const keys = dirty;
    const all = forceAll;
    dirty = /* @__PURE__ */ new Set();
    forceAll = false;
    if (all) {
      for (const task of active) runEnsure(task);
    } else if (keys.size > 0) {
      for (const task of active) {
        const scopes = task.scopes;
        if (scopes === void 0 || scopes.some((key) => keys.has(key))) runEnsure(task);
      }
    }
  };
  const schedule = () => {
    if (pending !== null) return;
    pending = options.requestFrame(() => {
      pending = null;
      flush();
    });
  };
  const register = (task) => {
    registered.add(task);
    if (active !== null) {
      active.add(task);
      runEnsure(task);
    }
    return () => {
      registered.delete(task);
      if (active !== null && active.delete(task)) runDispose(task);
    };
  };
  const activate = () => {
    if (active !== null) return;
    active = new Set(registered);
    forceAll = true;
    flush();
  };
  const deactivate = () => {
    if (pending !== null) {
      pending();
      pending = null;
    }
    dirty.clear();
    forceAll = false;
    if (active !== null) {
      const snapshot = active;
      active = null;
      for (const task of snapshot) runDispose(task);
    }
  };
  return {
    get size() {
      return registered.size;
    },
    register,
    activate,
    deactivate,
    note: (keys) => {
      for (const key of keys) dirty.add(key);
      schedule();
    },
    flush
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/i18n/locales.ts
var NS = "dshWebMobileNav";
var zh = {
  "open": "打开目录",
  "back": "返回",
  "backToConversation": "返回会话",
  "files": "文件浏览",
  "previewFullscreen": "全屏预览",
  "previewExitFullscreen": "退出全屏",
  "questionExpand": "展开回答",
  "questionCollapse": "收起回答",
  "chatJumpLabel": "会话内跳转",
  "chatJumpTop": "跳到第一条提问",
  "chatJumpPrev": "上一条提问",
  "chatJumpNext": "下一条提问",
  "chatJumpBottom": "回到最新回复"
};
var en = {
  "open": "Open directory",
  "back": "Back",
  "backToConversation": "Back to conversation",
  "files": "Files",
  "previewFullscreen": "Fullscreen preview",
  "previewExitFullscreen": "Exit fullscreen",
  "questionExpand": "Expand answer",
  "questionCollapse": "Collapse answer",
  "chatJumpLabel": "Jump within the conversation",
  "chatJumpTop": "First message",
  "chatJumpPrev": "Previous message",
  "chatJumpNext": "Next message",
  "chatJumpBottom": "Back to the latest reply"
};

// tavern-plugin/packages/dsh-web-mobile/src/client/platform/motion.ts
function isReducedMotion() {
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root !== null && root.getAttribute("data-dsh-motion") === "reduced") return true;
  }
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function reducedMotionQuery() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
  return window.matchMedia("(prefers-reduced-motion: reduce)");
}

// tavern-plugin/packages/dsh-web-mobile/src/client/platform/visible-band.ts
var VISIBLE_BAND_EVENT = "dsh-mobile-visible-band";
function effectiveVisibleHeight() {
  const inner = window.innerHeight;
  return Math.max(1, Math.min(inner, window.visualViewport?.height ?? inner));
}

// tavern-plugin/packages/dsh-web-mobile/src/client/platform/drawer-open.ts
var TEXT_ENTRY_SELECTOR = '[contenteditable]:not([contenteditable="false"]), textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"], input[type="password"], input[type="number"]';
var KEYBOARD_MIN_PX = 120;
var KEYBOARD_SETTLE_MS = 60;
var KEYBOARD_WAIT_CAP_MS = 450;
var state = {
  hook: null,
  cancelPending: null
};
function onDrawerOpening(hook) {
  state.hook = hook;
  return () => {
    if (state.hook === hook) state.hook = null;
  };
}
function drawerOpening() {
  state.hook?.();
}
function softKeyboardUp() {
  const stable = Number.parseFloat(document.documentElement.style.getPropertyValue("--dsh-web-mobile-vh"));
  const base = Number.isFinite(stable) && stable > 0 ? stable : window.innerHeight;
  const visible = effectiveVisibleHeight();
  return base - visible > KEYBOARD_MIN_PX;
}
function releaseTextFocus() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !active.matches(TEXT_ENTRY_SELECTOR)) return false;
  const keyboardWasUp = softKeyboardUp();
  active.blur();
  return keyboardWasUp;
}
function openDrawerAfterKeyboard(open) {
  if (state.cancelPending !== null) {
    state.cancelPending();
    return;
  }
  if (!releaseTextFocus()) {
    open();
    return;
  }
  let quietTimer = 0;
  const onResize = () => {
    window.clearTimeout(quietTimer);
    if (!softKeyboardUp()) quietTimer = window.setTimeout(finish, KEYBOARD_SETTLE_MS);
  };
  const cancel = () => {
    window.clearTimeout(quietTimer);
    window.clearTimeout(capTimer);
    window.visualViewport?.removeEventListener("resize", onResize);
    window.removeEventListener("resize", onResize);
    state.cancelPending = null;
  };
  const finish = () => {
    cancel();
    open();
  };
  const capTimer = window.setTimeout(finish, KEYBOARD_WAIT_CAP_MS);
  state.cancelPending = cancel;
  window.visualViewport?.addEventListener("resize", onResize);
  window.addEventListener("resize", onResize);
}
function openNativeDrawer(drag, frame) {
  const host = window;
  if (!host.__dshOpenNativeDrawer || frame && getComputedStyle(frame).direction === "rtl") return false;
  return host.__dshOpenNativeDrawer(drag, isReducedMotion()) === true;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/drawer-layer.ts
function fadeDimOut() {
  fadeHook?.();
}
var fadeHook = null;
var MODAL_BAND = "data-mobile-nav-modal-band";
var DIM_FADE_MS = 280;
var BAND_RELEASE_MS = DIM_FADE_MS + 60;
var OPEN_CONFIRM_MS = 120;
var FAB_BACK_ICON = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true" width="18" height="18"><path d="M9.8 3.4 5.2 8l4.6 4.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
var FAB_DRAWER_ICON = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true" width="18" height="18"><path fill-rule="evenodd" clip-rule="evenodd" d="M9.67272 0.522841C10.8339 0.522841 11.76 0.522714 12.4963 0.602493C13.2453 0.683657 13.8789 0.854248 14.4264 1.25197C14.7504 1.48739 15.0355 1.77247 15.2709 2.0965C15.6686 2.64394 15.8392 3.27758 15.9204 4.02655C16.0002 4.7629 16 5.68895 16 6.85014V9.14986C16 10.3111 16.0002 11.2371 15.9204 11.9735C15.8392 12.7224 15.6686 13.3561 15.2709 13.9035C15.0355 14.2275 14.7504 14.5126 14.4264 14.748C13.8789 15.1458 13.2453 15.3163 12.4963 15.3975C11.76 15.4773 10.8339 15.4772 9.67272 15.4772H6.3273C5.16611 15.4772 4.24006 15.4773 3.50371 15.3975C2.75474 15.3163 2.1211 15.1458 1.57366 14.748C1.24963 14.5126 0.964549 14.2275 0.729131 13.9035C0.331407 13.3561 0.160817 12.7224 0.0796529 11.9735C-0.000126137 11.2371 1.25338e-09 10.3111 1.25338e-09 9.14986V6.85014C1.25329e-09 5.68895 -0.000126137 4.7629 0.0796529 4.02655C0.160817 3.27758 0.331407 2.64394 0.729131 2.0965C0.964549 1.77247 1.24963 1.48739 1.57366 1.25197C2.1211 0.854248 2.75474 0.683657 3.50371 0.602493C4.24006 0.522714 5.16611 0.522841 6.3273 0.522841H9.67272ZM5.54303 1.88715V14.1118C5.78636 14.1128 6.04709 14.1169 6.3273 14.1169H9.67272C10.8639 14.1169 11.7032 14.1164 12.3493 14.0465C12.9824 13.9779 13.3497 13.8494 13.6268 13.6482C13.8354 13.4966 14.0195 13.3125 14.1711 13.1039C14.3723 12.8268 14.5007 12.4595 14.5693 11.8264C14.6393 11.1803 14.6398 10.341 14.6398 9.14986V6.85014C14.6398 5.65896 14.6393 4.81967 14.5693 4.1736C14.5007 3.54048 14.3723 3.17318 14.1711 2.89609C14.0195 2.68747 13.8354 2.50337 13.6268 2.35179C13.3497 2.1506 12.9824 2.02212 12.3493 1.95353C11.7032 1.88358 10.8639 1.88307 9.67272 1.88307H6.3273C6.04709 1.88307 5.78636 1.8862 5.54303 1.88715ZM4.1828 1.91166C3.99125 1.9216 3.8148 1.93577 3.65076 1.95353C3.01764 2.02212 2.65034 2.1506 2.37325 2.35179C2.16463 2.50337 1.98052 2.68747 1.82895 2.89609C1.62776 3.17318 1.49928 3.54048 1.43069 4.1736C1.36074 4.81967 1.36023 5.65896 1.36023 6.85014V9.14986C1.36023 10.341 1.36074 11.1803 1.43069 11.8264C1.49928 12.4595 1.62776 12.8268 1.82895 13.1039C1.98052 13.3125 2.16463 13.4966 2.37325 13.6482C2.65034 13.8494 3.01764 13.9779 3.65076 14.0465C4.29683 14.1164 5.13612 14.1169 6.3273 14.1169H9.67272C10.8639 14.1169 11.7032 14.1164 12.3493 14.0465C12.9824 13.9779 13.3497 13.8494 13.6268 13.6482C13.8354 13.4966 14.0195 13.3125 14.1711 13.1039C14.3723 12.8268 14.5007 12.4595 14.5693 11.8264C14.6393 11.1803 14.6398 10.341 14.6398 9.14986V6.85014C14.6398 5.65896 14.6393 4.81967 14.5693 4.1736C14.5007 3.54048 14.3723 3.17318 14.1711 2.89609C14.0195 2.68747 13.8354 2.50337 13.6268 2.35179C13.3497 2.1506 12.9824 2.02212 12.3493 1.95353C11.7032 1.88358 10.8639 1.88307 9.67272 1.88307H6.3273C5.13612 1.88307 4.29683 1.88358 3.65076 1.95353C3.47672 1.97129 3.30027 1.98546 3.10872 1.9954L4.1828 1.91166Z" fill="currentColor"/></svg>';
function createDrawerLayerTask(t, toggleSidebar, panelExit) {
  let fab = null;
  let hitLayer = null;
  let openConfirmTimer = null;
  let activeReleaseTimer = null;
  let dimHeldOff = false;
  let removeOpeningHook = null;
  const ensureHitLayer = (frame) => {
    if (hitLayer === null) {
      hitLayer = document.createElement("div");
      hitLayer.dataset.mobileNav = "hit";
      hitLayer.setAttribute("aria-hidden", "true");
      hitLayer.style.pointerEvents = "none";
      frame.appendChild(hitLayer);
    }
    return hitLayer;
  };
  const setDim = (frame, on) => {
    frame.setAttribute("data-mobile-nav-dim", on ? "1" : "0");
  };
  const setModalBand = (on) => {
    const body = document.body;
    if (body === void 0 || body === null) return;
    if (on) {
      if (!body.hasAttribute(MODAL_BAND)) body.setAttribute(MODAL_BAND, "");
    } else if (body.hasAttribute(MODAL_BAND)) body.removeAttribute(MODAL_BAND);
  };
  const cancelOpenConfirm = () => {
    if (openConfirmTimer === null) return;
    window.clearTimeout(openConfirmTimer);
    openConfirmTimer = null;
  };
  const cancelActiveRelease = () => {
    if (activeReleaseTimer === null) return;
    window.clearTimeout(activeReleaseTimer);
    activeReleaseTimer = null;
  };
  const releaseActiveAfter = (ms) => {
    cancelActiveRelease();
    activeReleaseTimer = window.setTimeout(() => {
      activeReleaseTimer = null;
      delete hitLayer?.dataset.active;
      setModalBand(false);
    }, ms);
  };
  const drawerOpen2 = () => {
    const frame = getFrame();
    if (frame === null) return false;
    return !frame.hasAttribute("data-sidebar-collapsed");
  };
  const heroPhase = () => document.querySelector('[data-phase="active"]') === null;
  const onFabClick = (event) => {
    if (panelExit !== null && panelExit.panelOpen()) {
      event.preventDefault();
      event.stopPropagation();
      panelExit.back();
      return;
    }
    toggleSidebar();
  };
  const syncFab = () => {
    if (fab === null) return;
    const onPanel = panelExit !== null && panelExit.panelOpen();
    const onSubpage = onPanel && panelExit !== null && panelExit.subpageOpen();
    const mode = onSubpage ? "back-level" : onPanel ? "exit-panel" : "open-drawer";
    if (fab.dataset.mobileNavFabMode === mode) return;
    fab.dataset.mobileNavFabMode = mode;
    const label = onSubpage ? t("back") : onPanel ? t("backToConversation") : t("open");
    fab.setAttribute("aria-label", label);
    fab.title = label;
    fab.innerHTML = onPanel ? FAB_BACK_ICON : FAB_DRAWER_ICON;
  };
  const showNow = () => {
    const frame = getFrame();
    if (frame === null || !frame.hasAttribute("data-sidebar-collapsed")) return;
    dimHeldOff = false;
    ensureHitLayer(frame);
    setDim(frame, true);
    cancelOpenConfirm();
    openConfirmTimer = window.setTimeout(() => {
      openConfirmTimer = null;
      sync();
    }, OPEN_CONFIRM_MS);
  };
  const sync = () => {
    fadeHook = () => {
      const frame2 = getFrame();
      dimHeldOff = true;
      if (frame2 !== null) setDim(frame2, false);
      if (hitLayer !== null) hitLayer.style.pointerEvents = "none";
      releaseActiveAfter(BAND_RELEASE_MS);
    };
    removeOpeningHook ??= onDrawerOpening(showNow);
    const frame = getFrame();
    if (frame === null) return;
    const hit = ensureHitLayer(frame);
    if (drawerOpen2()) {
      cancelOpenConfirm();
      if (!dimHeldOff) {
        cancelActiveRelease();
        setDim(frame, true);
        hit.dataset.active = "";
        hit.style.pointerEvents = "auto";
        setModalBand(true);
      }
    } else if (openConfirmTimer === null) {
      dimHeldOff = false;
      setDim(frame, false);
      if (hit.style.pointerEvents !== "none") {
        hit.style.pointerEvents = "none";
        releaseActiveAfter(BAND_RELEASE_MS);
      }
    }
    const onSubpage = panelExit !== null && panelExit.subpageOpen();
    if (heroPhase() && !drawerOpen2() && !onSubpage && fab === null) {
      fab = document.createElement("button");
      fab.type = "button";
      fab.dataset.mobileNav = "fab";
      fab.setAttribute("aria-label", t("open"));
      fab.title = t("open");
      fab.addEventListener("click", onFabClick);
      frame.appendChild(fab);
    } else if ((!heroPhase() || drawerOpen2() || onSubpage) && fab !== null) {
      fab.remove();
      fab = null;
    }
    syncFab();
  };
  return {
    name: "drawer-layer",
    scopes: ["*", "data-sidebar-collapsed", "data-phase"],
    ensure: sync,
    dispose: () => {
      cancelOpenConfirm();
      cancelActiveRelease();
      removeOpeningHook?.();
      removeOpeningHook = null;
      fadeHook = null;
      setModalBand(false);
      getFrame()?.removeAttribute("data-mobile-nav-dim");
      hitLayer?.remove();
      hitLayer = null;
      fab?.remove();
      fab = null;
    }
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/image-zoom-core.ts
var MIN_SCALE = 1;
var MAX_SCALE = 4;
var DOUBLE_TAP_SCALE = 2.5;
function clampScale(n) {
  if (Number.isNaN(n)) return MIN_SCALE;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));
}
function identityZoom() {
  return { scale: MIN_SCALE, x: 0, y: 0 };
}
function zoomAround(state2, factor, anchor) {
  if (!Number.isFinite(factor) || factor <= 0) return { ...state2 };
  if (!(state2.scale > 0)) return identityZoom();
  const nextScale = clampScale(state2.scale * factor);
  if (nextScale === MIN_SCALE) return identityZoom();
  const ratio = nextScale / state2.scale;
  return {
    scale: nextScale,
    x: anchor.x - (anchor.x - state2.x) * ratio,
    y: anchor.y - (anchor.y - state2.y) * ratio
  };
}
function clampTranslation(state2, viewport) {
  const scale = clampScale(state2.scale);
  if (scale === MIN_SCALE) return identityZoom();
  const width = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 0;
  const height = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 0;
  const boundX = (scale - 1) * width / 2;
  const boundY = (scale - 1) * height / 2;
  const x = Number.isFinite(state2.x) ? Math.min(boundX, Math.max(-boundX, state2.x)) : 0;
  const y = Number.isFinite(state2.y) ? Math.min(boundY, Math.max(-boundY, state2.y)) : 0;
  return { scale, x, y };
}
function pinchFactor(prev, next) {
  const from = Math.hypot(prev.x, prev.y);
  const to = Math.hypot(next.x, next.y);
  if (from === 0) return 1;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 1;
  return to / from;
}
function doubleTapTarget(state2) {
  return state2.scale <= MIN_SCALE ? { scale: DOUBLE_TAP_SCALE, x: 0, y: 0 } : identityZoom();
}
function dismissProgress(dy, viewportHeight) {
  if (!Number.isFinite(dy) || dy <= 0) return 0;
  const span = Number.isFinite(viewportHeight) && viewportHeight > 0 ? Math.max(220, viewportHeight * 0.45) : 320;
  return Math.min(1, dy / span);
}
function dismissScale(progress) {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return 1 - 0.15 * p;
}
function dismissOpacity(progress) {
  const p = Number.isFinite(progress) ? Math.min(1, Math.max(0, progress)) : 0;
  return Math.max(0.25, 1 - 0.72 * p);
}
function shouldDismissDrag(dy, velocityY, viewportHeight) {
  if (!Number.isFinite(dy) || dy <= 0) return false;
  const h = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const threshold = Math.min(120, Math.max(72, h * 0.14));
  if (dy >= threshold) return true;
  return dy > 24 && Number.isFinite(velocityY) && velocityY >= 0.55;
}
function stepInertia(state2, vx, vy, dtMs, viewport) {
  const dt = Number.isFinite(dtMs) ? Math.min(34, Math.max(0, dtMs)) : 0;
  const safeVx = Number.isFinite(vx) ? vx : 0;
  const safeVy = Number.isFinite(vy) ? vy : 0;
  if (dt === 0) return { state: { ...state2 }, vx: safeVx, vy: safeVy, done: Math.hypot(safeVx, safeVy) < 0.04 };
  const nextRaw = { scale: state2.scale, x: state2.x + safeVx * dt, y: state2.y + safeVy * dt };
  const clamped = clampTranslation(nextRaw, viewport);
  const decay = Math.exp(-dt / 140);
  const hitX = Math.abs(clamped.x - nextRaw.x) > 0.01;
  const hitY = Math.abs(clamped.y - nextRaw.y) > 0.01;
  const nextVx = hitX ? 0 : safeVx * decay;
  const nextVy = hitY ? 0 : safeVy * decay;
  return { state: clamped, vx: nextVx, vy: nextVy, done: Math.hypot(nextVx, nextVy) < 0.04 };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/raf-scheduler.ts
var MAX_FRAME_STEP_MS = 34;
function createFrameClock(maxStepMs = MAX_FRAME_STEP_MS) {
  const limit = Number.isFinite(maxStepMs) && maxStepMs > 0 ? maxStepMs : MAX_FRAME_STEP_MS;
  let initialized = false;
  let lastRaw = 0;
  let totalSkipped = 0;
  return {
    step(rawTimestampMs) {
      const raw = Number.isFinite(rawTimestampMs) ? rawTimestampMs : lastRaw;
      if (!initialized) {
        initialized = true;
        lastRaw = raw;
        return { time: raw, dt: 0, skipped: 0 };
      }
      const rawDelta = Math.max(0, raw - lastRaw);
      const dt = Math.min(limit, rawDelta);
      totalSkipped += Math.max(0, rawDelta - dt);
      lastRaw = raw;
      return { time: raw - totalSkipped, dt, skipped: totalSkipped };
    },
    reset() {
      initialized = false;
      lastRaw = 0;
      totalSkipped = 0;
    }
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/image-lightbox-zoom.ts
function createImageLightboxZoomTask() {
  let root = null;
  let image = null;
  let zoom = identityZoom();
  const pointers = /* @__PURE__ */ new Map();
  let pan = null;
  let pinch = null;
  let lastTap = null;
  let transitionTimer = 0;
  let dismissTimer = 0;
  let inertiaFrame = 0;
  const inertiaClock = createFrameClock();
  let inertiaVx = 0;
  let inertiaVy = 0;
  let samples2 = [];
  let dismissDrag = null;
  const SAMPLES_WINDOW_MS = 60;
  const ZOOM_EASE = "transform 220ms cubic-bezier(.32, .72, 0, 1)";
  const triggerHaptic = (kind) => {
    try {
      window.DshTavernNative?.haptic?.(kind);
    } catch {
    }
  };
  const pushSample2 = (t, x, y) => {
    samples2.push({ t, x, y });
    const cutoff = t - SAMPLES_WINDOW_MS;
    while (samples2.length > 2 && samples2[0].t < cutoff) samples2.shift();
  };
  const sampleVelocity = (now) => {
    if (samples2.length < 2) return { x: 0, y: 0 };
    const cutoff = now - SAMPLES_WINDOW_MS;
    let first = samples2[0];
    for (let i = 0; i < samples2.length; i += 1) {
      if (samples2[i].t >= cutoff) {
        first = samples2[i];
        break;
      }
    }
    const last = samples2[samples2.length - 1];
    const dt = last.t - first.t;
    if (dt <= 0) return { x: 0, y: 0 };
    return { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
  };
  const clearTransition = () => {
    if (transitionTimer !== 0) {
      window.clearTimeout(transitionTimer);
      transitionTimer = 0;
    }
    if (image !== null) {
      image.removeEventListener("transitionend", onTransitionEnd);
      image.style.transition = "";
    }
    if (root !== null) root.style.transition = "";
  };
  const clearDismissTimer = () => {
    if (dismissTimer !== 0) {
      window.clearTimeout(dismissTimer);
      dismissTimer = 0;
    }
  };
  const stopInertia = () => {
    if (inertiaFrame !== 0) {
      cancelAnimationFrame(inertiaFrame);
      inertiaFrame = 0;
    }
    inertiaClock.reset();
    inertiaVx = 0;
    inertiaVy = 0;
  };
  const onTransitionEnd = (event) => {
    if (event.target === image && event.propertyName === "transform") clearTransition();
  };
  const animateTransformOnce = (durationMs, easing) => {
    if (image === null) return;
    clearTransition();
    image.style.transition = `transform ${durationMs}ms ${easing}`;
    image.addEventListener("transitionend", onTransitionEnd);
    transitionTimer = window.setTimeout(clearTransition, durationMs + 40);
  };
  const requestClose = () => {
    if (root === null) return;
    const closeBtn = root.querySelector("button[aria-label], button");
    if (closeBtn !== null) {
      closeBtn.click();
      return;
    }
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  };
  const runInertiaStep = (now) => {
    inertiaFrame = 0;
    if (image === null || zoom.scale <= MIN_SCALE) return;
    const { dt } = inertiaClock.step(now);
    const step = stepInertia(zoom, inertiaVx, inertiaVy, dt > 0 ? dt : 16, viewport());
    zoom = step.state;
    inertiaVx = step.vx;
    inertiaVy = step.vy;
    paint();
    if (!step.done) inertiaFrame = requestAnimationFrame(runInertiaStep);
  };
  const startInertia = (vx, vy) => {
    stopInertia();
    if (isReducedMotion() || zoom.scale <= MIN_SCALE || Math.hypot(vx, vy) <= 0.12) return;
    inertiaVx = vx;
    inertiaVy = vy;
    inertiaClock.step(performance.now());
    inertiaFrame = requestAnimationFrame(runInertiaStep);
  };
  const viewport = () => ({
    width: window.innerWidth,
    height: window.innerHeight
  });
  const findLightbox = () => {
    for (const candidate of document.body.querySelectorAll(':scope > [role="dialog"][aria-modal="true"]')) {
      if (!(candidate instanceof HTMLElement)) continue;
      const found = candidate.querySelector(":scope > :first-child > img");
      if (found instanceof HTMLImageElement) return { root: candidate, image: found };
    }
    return null;
  };
  const clearImage = () => {
    if (image === null) return;
    image.removeEventListener("transitionend", onTransitionEnd);
    image.style.transform = "";
    image.style.transformOrigin = "";
    image.style.transition = "";
    image.style.willChange = "";
    image = null;
  };
  const detach = () => {
    stopInertia();
    clearTransition();
    clearDismissTimer();
    if (root !== null) {
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("pointermove", onPointerMove);
      root.removeEventListener("pointerup", onPointerUp);
      root.removeEventListener("pointercancel", onPointerCancel);
      root.removeEventListener("gesturestart", onGestureStart);
      root.removeEventListener("touchmove", onTouchMove);
      root.style.opacity = "";
      root.style.transition = "";
      if (root.getAttribute("data-mobile-nav") === "image-lightbox") {
        root.removeAttribute("data-mobile-nav");
      }
    }
    clearImage();
    pointers.clear();
    samples2 = [];
    dismissDrag = null;
    pan = null;
    pinch = null;
    lastTap = null;
    zoom = identityZoom();
    root = null;
  };
  const baseCentre = () => {
    if (image === null) return { x: 0, y: 0 };
    const rect = image.getBoundingClientRect();
    return { x: rect.left + rect.width / 2 - zoom.x, y: rect.top + rect.height / 2 - zoom.y };
  };
  const paint = () => {
    if (image === null) return;
    image.style.transform = "translate3d(" + zoom.x + "px, " + zoom.y + "px, 0) scale(" + zoom.scale + ")";
  };
  const startPinch = () => {
    const points = [...pointers.values()];
    const first = points[0];
    const second = points[1];
    if (first === void 0 || second === void 0) return;
    const startMid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    const centre = baseCentre();
    pinch = {
      startSpan: { x: second.x - first.x, y: second.y - first.y },
      startMid,
      startZoom: { ...zoom },
      anchor: { x: startMid.x - centre.x, y: startMid.y - centre.y }
    };
    pan = null;
  };
  const onPointerDown = (event) => {
    if (event.pointerType === "mouse" || dismissTimer !== 0) return;
    stopInertia();
    clearTransition();
    if (root !== null && dismissDrag === null) root.style.opacity = "";
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size >= 2) {
      dismissDrag = null;
      if (root !== null) root.style.opacity = "";
      startPinch();
      return;
    }
    samples2 = [{ t: event.timeStamp, x: event.clientX, y: event.clientY }];
    dismissDrag = null;
    pan = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: zoom.x,
      originY: zoom.y,
      moved: false,
      startedOnImage: event.target === image
    };
  };
  const onPointerMove = (event) => {
    if (!pointers.has(event.pointerId)) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, point);
    if (pointers.size >= 2) {
      if (pinch === null) {
        dismissDrag = null;
        if (root !== null) root.style.opacity = "";
        startPinch();
        return;
      }
      const points = [...pointers.values()];
      const first = points[0];
      const second = points[1];
      if (first === void 0 || second === void 0) return;
      const mid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
      const factor = pinchFactor(pinch.startSpan, { x: second.x - first.x, y: second.y - first.y });
      const scaled = zoomAround(pinch.startZoom, factor, pinch.anchor);
      zoom = clampTranslation(
        {
          scale: scaled.scale,
          x: scaled.x + (mid.x - pinch.startMid.x),
          y: scaled.y + (mid.y - pinch.startMid.y)
        },
        viewport()
      );
      paint();
      return;
    }
    if (pan === null || pan.pointerId !== event.pointerId || !pan.startedOnImage) return;
    const dx = point.x - pan.startX;
    const dy = point.y - pan.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) pan.moved = true;
    pushSample2(event.timeStamp, point.x, point.y);
    if (zoom.scale <= MIN_SCALE) {
      if (dismissDrag === null && Math.hypot(dx, dy) > 8 && dy > 0 && dy > Math.abs(dx) * 1.2) {
        dismissDrag = { pointerId: event.pointerId, dx, dy, crossed: false };
      }
      if (dismissDrag !== null && dismissDrag.pointerId === event.pointerId && image !== null && root !== null) {
        dismissDrag.dx = dx;
        dismissDrag.dy = dy;
        const vh = viewport().height;
        const p = dismissProgress(dy, vh);
        image.style.transform = `translate3d(${dx * 0.35}px, ${dy}px, 0) scale(${dismissScale(p)})`;
        root.style.opacity = String(dismissOpacity(p));
        const vel = sampleVelocity(event.timeStamp);
        if (!dismissDrag.crossed && shouldDismissDrag(dy, vel.y, vh)) {
          dismissDrag.crossed = true;
          triggerHaptic("threshold");
        }
      }
      return;
    }
    zoom = clampTranslation({ scale: zoom.scale, x: pan.originX + dx, y: pan.originY + dy }, viewport());
    paint();
  };
  const onPointerUp = (event) => {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size >= 2) {
      startPinch();
      return;
    }
    if (pointers.size === 1) {
      const remaining = [...pointers.entries()][0];
      pinch = null;
      pan = null;
      dismissDrag = null;
      if (remaining !== void 0) {
        const [id, point] = remaining;
        pan = {
          pointerId: id,
          startX: point.x,
          startY: point.y,
          originX: zoom.x,
          originY: zoom.y,
          moved: true,
          startedOnImage: true
        };
      }
      return;
    }
    const activeDismiss = dismissDrag;
    dismissDrag = null;
    if (activeDismiss !== null && activeDismiss.pointerId === event.pointerId) {
      pan = null;
      pinch = null;
      lastTap = null;
      const vel2 = sampleVelocity(event.timeStamp);
      const vh = viewport().height;
      samples2 = [];
      if (shouldDismissDrag(activeDismiss.dy, vel2.y, vh)) {
        if (!isReducedMotion() && image !== null && root !== null) {
          image.style.transition = "transform 150ms cubic-bezier(.4, 0, 1, 1)";
          root.style.transition = "opacity 150ms cubic-bezier(.4, 0, 1, 1)";
          image.style.transform = `translate3d(${activeDismiss.dx * 0.35}px, ${Math.max(vh * 0.38, activeDismiss.dy + 120)}px, 0) scale(0.84)`;
          root.style.opacity = "0";
          dismissTimer = window.setTimeout(() => {
            dismissTimer = 0;
            requestClose();
          }, 150);
        } else {
          requestClose();
        }
        return;
      }
      if (!isReducedMotion() && image !== null && root !== null) {
        animateTransformOnce(200, "cubic-bezier(.32, .72, 0, 1)");
        root.style.transition = "opacity 200ms cubic-bezier(.32, .72, 0, 1)";
        root.style.opacity = "";
      } else if (root !== null) {
        root.style.opacity = "";
      }
      zoom = identityZoom();
      paint();
      return;
    }
    const tap = pan;
    pan = null;
    pinch = null;
    const vel = sampleVelocity(event.timeStamp);
    samples2 = [];
    if (tap === null || tap.pointerId !== event.pointerId || !tap.startedOnImage) {
      lastTap = null;
      return;
    }
    if (tap.moved) {
      lastTap = null;
      if (zoom.scale > MIN_SCALE) startInertia(vel.x, vel.y);
      return;
    }
    const at = Date.now();
    if (lastTap !== null && at - lastTap.at <= 320 && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= 28) {
      zoom = clampTranslation(doubleTapTarget(zoom), viewport());
      lastTap = null;
      if (!isReducedMotion()) animateTransformOnce(220, "cubic-bezier(.32, .72, 0, 1)");
      paint();
      return;
    }
    lastTap = { at, x: event.clientX, y: event.clientY };
  };
  const onPointerCancel = (event) => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) {
      if (dismissDrag !== null) {
        dismissDrag = null;
        if (root !== null) root.style.opacity = "";
        zoom = identityZoom();
        paint();
      }
      samples2 = [];
      pan = null;
      lastTap = null;
    }
  };
  const onGestureStart = (event) => {
    event.preventDefault();
  };
  const onTouchMove = (event) => {
    if (event.touches.length > 1) event.preventDefault();
  };
  const attach = (nextRoot, nextImage) => {
    root = nextRoot;
    image = nextImage;
    zoom = identityZoom();
    pointers.clear();
    pan = null;
    pinch = null;
    lastTap = null;
    root.setAttribute("data-mobile-nav", "image-lightbox");
    image.style.transformOrigin = "50% 50%";
    image.style.willChange = "transform";
    root.addEventListener("pointerdown", onPointerDown);
    root.addEventListener("pointermove", onPointerMove);
    root.addEventListener("pointerup", onPointerUp);
    root.addEventListener("pointercancel", onPointerCancel);
    root.addEventListener("gesturestart", onGestureStart);
    root.addEventListener("touchmove", onTouchMove, { passive: false });
  };
  return {
    name: "image-lightbox-zoom",
    scopes: ["*"],
    ensure: () => {
      const found = findLightbox();
      if (found === null) {
        detach();
        return;
      }
      if (root === found.root) {
        if (image !== found.image) {
          clearImage();
          image = found.image;
          zoom = identityZoom();
          image.style.transformOrigin = "50% 50%";
          image.style.willChange = "transform";
        }
        return;
      }
      detach();
      attach(found.root, found.image);
    },
    dispose: () => {
      detach();
    }
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/gesture-guard.ts
var consumed = /* @__PURE__ */ new WeakMap();
var strokeLocked = false;
function markStrokeLocked() {
  strokeLocked = true;
}
function clearStrokeLocked() {
  strokeLocked = false;
}
function isStrokeLocked() {
  return strokeLocked;
}
function isElementLike(value) {
  return typeof value === "object" && value !== null && "parentElement" in value && value.parentElement !== void 0;
}
function markGestureConsumed(target, windowMs, upTo) {
  const until = performance.now() + windowMs;
  if (!isElementLike(target)) {
    if (typeof target !== "object" && typeof target !== "function" || target === null) return;
    consumed.set(target, until);
    return;
  }
  let el = target;
  while (el !== null) {
    consumed.set(el, until);
    if (el === upTo) break;
    el = isElementLike(el.parentElement) ? el.parentElement : null;
  }
}
function consumeIfGestured(event) {
  const now = performance.now();
  const target = event.target;
  if (!isElementLike(target)) {
    if (typeof target !== "object" && typeof target !== "function" || target === null) return false;
    const until = consumed.get(target);
    if (until === void 0) return false;
    if (until <= now) {
      consumed.delete(target);
      return false;
    }
    return true;
  }
  let el = target;
  while (el !== null) {
    const until = consumed.get(el);
    if (until !== void 0) {
      if (until <= now) {
        consumed.delete(el);
      } else {
        return true;
      }
    }
    el = isElementLike(el.parentElement) ? el.parentElement : null;
  }
  return false;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/drawer-motion.ts
var CLOSING = "data-mobile-drawer-closing";
var DURATION = "--mobile-drawer-duration";
var DOCKED = '[data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]';
function drawerProgress(width, dx, start, side) {
  const value = start + dx / width;
  return side === 1 ? Math.max(0, Math.min(1, value)) : Math.min(0, Math.max(-1, value)) + 0;
}
function beginPhoneDrawerFollow(frame, side, rtl) {
  const center = side === 1 ? frame.querySelector(':scope > [class*="_centerCol"]') : null;
  const left = side === 1 ? getDrawer() : null;
  const right = side === -1 ? getRightDrawer() : null;
  const panes = left ? [left] : Array.from(right?.querySelectorAll(DOCKED) ?? []);
  const direction = rtl ? -1 : 1;
  const width = 100 * PHONE_DRAWER_FRACTION;
  frame.style.setProperty(DURATION, "0s");
  frame.dataset.mobileDrawerDrag = "";
  return {
    frame,
    move(progress) {
      if (center !== null) {
        center.style.transform = `translateX(${direction * width * progress}vw)`;
      }
      const offset = side === 1 ? `${direction * (progress - 1) * 100}%` : `${direction * (1 + progress) * 100}%`;
      for (const pane of panes) pane.style.setProperty("transform", `translateX(${offset})`, "important");
    },
    release() {
      void frame.getBoundingClientRect();
      frame.style.removeProperty(DURATION);
      delete frame.dataset.mobileDrawerDrag;
      center?.style.removeProperty("transform");
      for (const pane of panes) pane.style.removeProperty("transform");
    }
  };
}
function holdPhoneDrawerClosed(frame) {
  if (window.matchMedia(PHONE_DRAWER_QUERY).matches) frame.setAttribute(CLOSING, "");
}
function finishPhoneDrawerClose(frame, release) {
  const done = () => {
    frame.removeAttribute(CLOSING);
    release();
  };
  if (frame.hasAttribute("data-sidebar-collapsed") || !frame.hasAttribute(CLOSING)) {
    done();
    return;
  }
  const finish = () => {
    observer.disconnect();
    window.clearTimeout(timeout);
    done();
  };
  const observer = new MutationObserver(() => {
    if (frame.hasAttribute("data-sidebar-collapsed")) finish();
  });
  observer.observe(frame, { attributes: true, attributeFilter: ["data-sidebar-collapsed"] });
  const timeout = window.setTimeout(finish, 1e3);
  return finish;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/sidebar-swipe.ts
var LOCK_PX = 8;
var OPEN_DISTANCE_RATIO = 0.16;
var CLOSE_DISTANCE_RATIO = 0.13;
var VELOCITY_WINDOW_MS = 60;
var OPEN_VELOCITY = 0.45;
var CLOSE_VELOCITY = 0.45;
var COOLDOWN_MS = 350;
var CONSUME_WINDOW_MS = 300;
var OPEN_FOLLOW_ARM_PX = 8;
var OPEN_ARM_DOMINANCE = 1.2;
function openArmReady(travelPx, dy) {
  if (travelPx < OPEN_FOLLOW_ARM_PX) return false;
  return Math.abs(travelPx) >= Math.abs(dy) * OPEN_ARM_DOMINANCE;
}
var CLOSED_SLOT_PCT = 110;
var COMMIT_ANIM_MS = 280;
var OPEN_FOLLOW_BASE_PCT = 101;
var FILES_DISTANCE_RATIO = 0.16;
var FILES_VELOCITY = 0.45;
var trackingPointer = 0;
var tracking = false;
var samples = [];
var startX = 0;
var startY = 0;
var lockDrawerOpen = false;
var cooldownUntil = 0;
var consumedEl = null;
var followDrawer = null;
var followEngaged = false;
var strokeClosedTx = 0;
var strokeRtl = false;
var openFollowArmed = false;
var openFollowRefused = false;
var strokeMode = "drawer";
var strokePhone = false;
var strokeDirectionRtl = null;
var lockFilesOpen = false;
var filesToggleFn = () => false;
function classifySwipe(t, m, rtl) {
  const dx = rtl ? -m.dx : m.dx;
  if (Math.abs(dx) <= t.lockPx) return "none";
  if (Math.abs(dx) <= Math.abs(m.dy)) return "none";
  if (t.drawerOpen) {
    const travel = Math.abs(dx);
    if (travel / t.viewportWidthPx >= t.closeDistanceRatio) return "close";
    const velX2 = rtl ? -m.velX : m.velX;
    if (velX2 > 0 !== dx > 0) return "none";
    return Math.abs(velX2) >= t.closeVelocity ? "close" : "none";
  }
  if (dx <= 0) return "none";
  if (dx / t.viewportWidthPx >= t.openDistanceRatio) return "open";
  const velX = rtl ? -m.velX : m.velX;
  return velX >= t.openVelocity ? "open" : "none";
}
function classifyFilesSwipe(t, m, rtl) {
  const dx = rtl ? -m.dx : m.dx;
  if (Math.abs(dx) <= t.lockPx) return "none";
  if (Math.abs(dx) <= Math.abs(m.dy)) return "none";
  const velX = rtl ? -m.velX : m.velX;
  if (dx < 0) {
    if (t.panelOpen || t.drawerOpen) return "none";
    if (-dx / t.viewportWidthPx >= t.distanceRatio) return "files";
    if (velX > 0 !== dx > 0) return "none";
    return -velX >= t.velocity ? "files" : "none";
  }
  if (t.drawerOpen) {
    const closeRatio = t.drawerCloseDistanceRatio ?? t.distanceRatio;
    if (dx / t.viewportWidthPx >= closeRatio) return "close";
    if (velX <= 0) return "none";
    return velX >= t.velocity ? "close" : "none";
  }
  if (t.panelOpen) {
    if (dx / t.viewportWidthPx >= t.distanceRatio) return "files";
    if (velX > 0 !== dx > 0) return "none";
    return velX >= t.velocity ? "files" : "none";
  }
  return "none";
}
function slidingVelocity(samples2, windowMs, now) {
  const cutoff = now - windowMs;
  const inWindow = samples2.filter((s) => s.t >= cutoff);
  if (inWindow.length < 2) return 0;
  const a = inWindow[inWindow.length - 2];
  const b = inWindow[inWindow.length - 1];
  const dt = b.t - a.t;
  if (dt <= 0) return 0;
  return (b.x - a.x) / dt;
}
function openStateStartMode(drawerOpen2, panelOpen) {
  return !drawerOpen2 && panelOpen ? "files" : "drawer";
}
function closedStateStrokeMode(rightward) {
  return rightward ? "drawer" : "files";
}
function followTranslate(closedTx, dx, rtl, drawerOpen2) {
  const dir = closedTx <= 0 ? -1 : 1;
  const slot = Math.abs(closedTx);
  const d = rtl ? -dx : dx;
  if (drawerOpen2) {
    if (d >= 0) return null;
    return dir * Math.min(slot, -d) + 0;
  }
  if (d <= 0) return null;
  return dir * (slot - Math.min(slot, d)) + 0;
}
function followOpenTransform(travelPx, rtl) {
  const t = rtl ? -travelPx : travelPx;
  if (t <= 0) return null;
  return rtl ? `translateX(max(0px, calc(${OPEN_FOLLOW_BASE_PCT}% - ${t}px)))` : `translateX(min(0px, calc(-${OPEN_FOLLOW_BASE_PCT}% + ${t}px)))`;
}
function findHorizontalScroller(node) {
  let cur = node;
  while (cur !== null) {
    if ((cur.overflowX === "auto" || cur.overflowX === "scroll") && cur.scrollWidth > cur.clientWidth + 1) {
      return cur;
    }
    cur = cur.parent;
  }
  return null;
}
function findDrawer() {
  return getDrawer();
}
function drawerOpen() {
  const frame = getFrame();
  return frame !== null && !frame.hasAttribute("data-sidebar-collapsed");
}
function filesPanelOpen() {
  const panel = getRightDrawer();
  return panel !== null && panel.hasAttribute("data-sidebar-right-open");
}
function chainFrom(target) {
  let node = null;
  let el = target;
  while (el !== null) {
    const overflowX = getComputedStyle(el).overflowX;
    const scrollable = overflowX === "auto" || overflowX === "scroll";
    node = {
      parent: node,
      scrollWidth: scrollable ? el.scrollWidth : 0,
      clientWidth: scrollable ? el.clientWidth : 0,
      overflowX
    };
    el = el.parentElement;
  }
  return node;
}
function modalOpen() {
  return foreignModalOpen();
}
function takeoverActive() {
  if (document.documentElement.hasAttribute("data-dsh-taskboard-active") || document.documentElement.hasAttribute("data-dsh-ssh-active") || document.querySelector("[data-conversation-composer-overlay]") !== null) {
    return true;
  }
  for (const el of document.querySelectorAll("[data-trajectory-scroll]")) {
    if (el.closest('[hidden], [aria-hidden="true"]')) continue;
    const style = getComputedStyle(el);
    if (style.pointerEvents === "none" || style.visibility !== "visible") continue;
    if (el.checkVisibility?.({ checkOpacity: true }) === false) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) return true;
  }
  return false;
}
function selectionOwnsStroke() {
  if (typeof window === "undefined") return false;
  const sel = window.getSelection();
  if (sel !== null && !sel.isCollapsed) return true;
  if (typeof document === "undefined") return false;
  const el = document.activeElement;
  if (el === null) return false;
  const tag = el.tagName;
  if (tag !== "TEXTAREA" && tag !== "INPUT") return false;
  try {
    const { selectionStart: start, selectionEnd: end } = el;
    return typeof start === "number" && typeof end === "number" && start !== end;
  } catch {
    return false;
  }
}
function onCooldown() {
  return performance.now() < cooldownUntil;
}
function dragMarkYields(event) {
  if (document.documentElement.hasAttribute("data-mobile-nav-dragging")) return true;
  if (document.body.hasAttribute("data-mobile-nav-dragging")) return true;
  return event.target instanceof Element && event.target.closest("[data-mobile-nav-dragging]") !== null;
}
var FLOATING_WIDGET_MAX_PX = 200;
function findFloatingWidget(target) {
  const widget = target.closest(".dsh-pet-root") ?? target.closest('[data-dockkit-host="float"]');
  if (widget !== null) return widget;
  if (target.closest('[data-mobile-nav="frame"]') !== null) return null;
  let el = target;
  while (el !== null) {
    if (el instanceof HTMLElement) {
      const cs = getComputedStyle(el);
      if (cs.position === "fixed" || cs.position === "absolute") {
        if (el.offsetWidth <= FLOATING_WIDGET_MAX_PX && el.offsetHeight <= FLOATING_WIDGET_MAX_PX) {
          return el;
        }
      }
    }
    el = el.parentElement;
  }
  return null;
}
function floatingWidgetYields(event) {
  return event.target instanceof Element && findFloatingWidget(event.target) !== null;
}
function startFollow() {
  followDrawer = null;
  followEngaged = false;
  openFollowArmed = false;
  openFollowRefused = false;
  strokeRtl = frameRtl();
  const drawer = findDrawer();
  if (drawer === null) return;
  if (!lockDrawerOpen) return;
  followDrawer = drawer;
  const slot = drawer.getBoundingClientRect().width * CLOSED_SLOT_PCT / 100;
  strokeClosedTx = strokeRtl ? slot : -slot;
}
var cvDeferred = false;
var armRevealRaf = 0;
function revealDrawerContent() {
  if (!cvDeferred) return;
  cvDeferred = false;
  followDrawer?.style.removeProperty("content-visibility");
  const el = findDrawer();
  if (el !== null && el !== followDrawer) el.style.removeProperty("content-visibility");
}
function armOpenFollow(ctx) {
  if (openFollowArmed || openFollowRefused) return;
  const drawer = findDrawer();
  if (drawer === null || modalOpen() || takeoverActive()) {
    openFollowRefused = true;
    return;
  }
  followDrawer = drawer;
  if (typeof followEngaged !== "object") {
    followEngaged = true;
    drawer.style.setProperty("transition", "none", "important");
    const pinned = followOpenTransform(1e-4, strokeRtl);
    drawer.style.setProperty("transform", pinned ?? `translateX(-${CLOSED_SLOT_PCT}%)`, "important");
  }
  drawer.style.setProperty("content-visibility", "hidden", "important");
  cvDeferred = true;
  openFollowArmed = true;
  releaseTextFocus();
  drawerOpening();
  ctx.layout.toggleSidebar();
  armRevealRaf = requestAnimationFrame(() => {
    armRevealRaf = requestAnimationFrame(() => {
      armRevealRaf = 0;
      revealDrawerContent();
    });
  });
}
function followPhoneDrawer(frame, progress, side) {
  if (typeof followEngaged !== "object" || followEngaged.frame !== frame) {
    if (typeof followEngaged === "object") followEngaged.release();
    followEngaged = beginPhoneDrawerFollow(frame, side, strokeRtl);
  }
  followEngaged.move(progress);
}
function applyFollow(ctx, dx, dy) {
  if (!tracking) return;
  const travel = strokeRtl ? -dx : dx;
  const phone = strokePhone ? getFrame() : null;
  const width = window.innerWidth * PHONE_DRAWER_FRACTION;
  if (phone === null && typeof followEngaged === "object") releaseFollowStyles();
  if (strokeMode === "files") {
    if (phone !== null && !lockDrawerOpen && followDrawer !== null) {
      const filesWidth = Math.max(1, window.innerWidth);
      followPhoneDrawer(phone, drawerProgress(filesWidth, travel, lockFilesOpen ? -1 : 0, -1), -1);
    }
    return;
  }
  if (!lockDrawerOpen) {
    if (!openFollowArmed) {
      if (!openArmReady(travel, dy)) return;
      if (phone !== null) followPhoneDrawer(phone, 0, 1);
      armOpenFollow(ctx);
      if (!openFollowArmed) return;
    }
    if (phone !== null) {
      followPhoneDrawer(phone, drawerProgress(width, travel, 0, 1), 1);
      return;
    }
    const value = followOpenTransform(dx, strokeRtl);
    if (value === null) {
      followDrawer?.style.setProperty(
        "transform",
        `translateX(-${CLOSED_SLOT_PCT}%)`,
        "important"
      );
      return;
    }
    followDrawer?.style.setProperty("transform", value, "important");
    return;
  }
  if (followDrawer === null) return;
  if (phone !== null) {
    followPhoneDrawer(phone, drawerProgress(width, travel, 1, 1), 1);
    return;
  }
  const tx = followTranslate(strokeClosedTx, dx, strokeRtl, lockDrawerOpen);
  if (tx === null) {
    followEngaged = true;
    followDrawer.style.setProperty("transition", "none", "important");
    followDrawer.style.setProperty("transform", "translateX(0px)", "important");
    return;
  }
  followEngaged = true;
  followDrawer.style.setProperty("transition", "none", "important");
  followDrawer.style.setProperty("transform", `translateX(${tx}px)`, "important");
}
function releaseFollowStyles() {
  if (typeof followEngaged === "object") followEngaged.release();
  const el = followDrawer;
  const engaged = followEngaged;
  followEngaged = false;
  if (!engaged || el === null) return;
  el.style.removeProperty("transition");
  el.style.removeProperty("transform");
}
function clearStaleFollowStyles() {
  if (tracking || pendingCommit !== null) return;
  const el = followDrawer ?? findDrawer();
  followDrawer = null;
  followEngaged = false;
  el?.style.removeProperty("transition");
  el?.style.removeProperty("transform");
}
var pendingCommit = null;
function finishPendingCommit() {
  const pending = pendingCommit;
  if (pending === null || pending.timer === -1) return;
  window.clearTimeout(pending.timer);
  pending.timer = -1;
  const release = () => {
    if (pendingCommit === pending) pendingCommit = null;
    pending.el.style.removeProperty("transition");
    pending.el.style.removeProperty("transform");
  };
  const frame = pending.el.parentElement;
  if (frame !== null && frame === getFrame() && !frame.hasAttribute("data-sidebar-collapsed")) {
    pending.ctx.layout.toggleSidebar();
  }
  if (frame !== null) pending.dispose = finishPhoneDrawerClose(frame, release);
  else release();
}
function commitWithAnimation(ctx, el, targetTx) {
  const inFlight = pendingCommit;
  if (inFlight?.el === el && (inFlight.target === targetTx || inFlight.timer === -1)) return;
  finishPendingCommit();
  pendingCommit?.dispose?.();
  if (typeof followEngaged === "object") followEngaged.release();
  const frame = el.parentElement;
  if (frame !== null) holdPhoneDrawerClosed(frame);
  if (isReducedMotion()) {
    fadeDimOut();
    cooldownUntil = performance.now() + COOLDOWN_MS;
    pendingCommit = { el, ctx, timer: 0, target: targetTx };
    finishPendingCommit();
    return;
  }
  const motion = window.matchMedia(PHONE_DRAWER_QUERY).matches ? "var(--mobile-drawer-motion)" : `${COMMIT_ANIM_MS}ms ease-in-out`;
  el.style.setProperty("transition", `transform ${motion}`, "important");
  if (el.style.getPropertyValue("transform") !== "") void el.getBoundingClientRect();
  el.style.setProperty("transform", targetTx, "important");
  fadeDimOut();
  cooldownUntil = performance.now() + COOLDOWN_MS;
  pendingCommit = {
    el,
    ctx,
    timer: window.setTimeout(finishPendingCommit, COMMIT_ANIM_MS + 40),
    target: targetTx
  };
}
function commitFollowClose(ctx) {
  const el = followDrawer;
  followDrawer = null;
  if (el === null) {
    releaseFollowStyles();
    ctx.layout.toggleSidebar();
    cooldownUntil = performance.now() + COOLDOWN_MS;
    return;
  }
  const slot = window.matchMedia(PHONE_DRAWER_QUERY).matches ? 100 : CLOSED_SLOT_PCT;
  const target = `translateX(${strokeRtl ? slot : -slot}%)`;
  commitWithAnimation(ctx, el, target);
  followEngaged = false;
}
function closeDrawerAnimated(ctx) {
  if (!drawerOpen()) return false;
  if (isReducedMotion()) return false;
  const drawer = findDrawer();
  if (drawer === null) return false;
  const slot = window.matchMedia(PHONE_DRAWER_QUERY).matches ? 100 : CLOSED_SLOT_PCT;
  const target = `translateX(${frameRtl() ? slot : -slot}%)`;
  commitWithAnimation(ctx, drawer, target);
  return true;
}
function openDrawerAnimated(ctx) {
  if (drawerOpen()) return false;
  if (isReducedMotion()) return false;
  const drawer = findDrawer();
  if (drawer === null || modalOpen() || takeoverActive()) return false;
  if (armRevealRaf !== 0) {
    cancelAnimationFrame(armRevealRaf);
    armRevealRaf = 0;
  }
  if (typeof drawer.__dshOpenWillChangeCleanup === "function") {
    drawer.__dshOpenWillChangeCleanup();
  }
  followDrawer = drawer;
  const pinned = getComputedStyle(drawer).transform;
  if (pinned !== "" && pinned !== "none") drawer.style.setProperty("transform", pinned, "important");
  drawer.style.setProperty("transition", "none", "important");
  drawer.style.setProperty("will-change", "transform");
  drawer.style.setProperty("content-visibility", "hidden", "important");
  cvDeferred = true;
  ctx.layout.toggleSidebar();
  armRevealRaf = requestAnimationFrame(() => {
    revealDrawerContent();
    void drawer.offsetWidth;
    armRevealRaf = requestAnimationFrame(() => {
      armRevealRaf = 0;
      if (drawerOpen()) {
        drawer.style.removeProperty("transition");
        drawer.style.removeProperty("transform");
        let settled = false;
        let timer = 0;
        const cleanup = () => {
          if (settled) return;
          settled = true;
          if (timer !== 0 && typeof window.clearTimeout === "function") window.clearTimeout(timer);
          if (typeof drawer.removeEventListener === "function") drawer.removeEventListener("transitionend", onEnd);
          if (drawer.__dshOpenWillChangeCleanup === cleanup) drawer.__dshOpenWillChangeCleanup = void 0;
          drawer.style.removeProperty("will-change");
        };
        const onEnd = (event) => {
          if (event && (event.target !== drawer || event.propertyName !== "transform")) return;
          cleanup();
        };
        drawer.__dshOpenWillChangeCleanup = cleanup;
        if (typeof drawer.addEventListener === "function") drawer.addEventListener("transitionend", onEnd);
        if (typeof window.setTimeout === "function") timer = window.setTimeout(cleanup, 320);
        else cleanup();
      } else {
        drawer.style.removeProperty("will-change");
      }
    });
  });
  return true;
}
function abortStroke(ctx, immediate = false) {
  if (pendingCommit !== null) {
    if (immediate) {
      finishPendingCommit();
      pendingCommit?.dispose?.();
    }
    return;
  }
  const wasArmed = openFollowArmed;
  openFollowArmed = false;
  openFollowRefused = false;
  revealDrawerContent();
  if (wasArmed && ctx !== null && followDrawer !== null && !immediate) {
    reset();
    commitFollowClose(ctx);
    return;
  }
  releaseFollowStyles();
  reset();
  if (wasArmed && ctx !== null) {
    ctx.layout.toggleSidebar();
    cooldownUntil = performance.now() + COOLDOWN_MS;
  }
}
function beginStroke(event) {
  if (pendingCommit !== null || onCooldown()) return false;
  if (modalOpen()) return false;
  if (takeoverActive()) return false;
  if (selectionOwnsStroke()) return false;
  if (dragMarkYields(event)) return false;
  if (floatingWidgetYields(event)) return false;
  if (!(event.target instanceof Element)) return false;
  if (findHorizontalScroller(chainFrom(event.target)) !== null) return false;
  const open = drawerOpen();
  const panelOpen = filesPanelOpen();
  if (open || panelOpen) {
    const frame = getFrame();
    if (frame === null) return false;
    const rect = frame.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right) return false;
    if (event.clientY < rect.top || event.clientY > rect.bottom) return false;
    if (event.target.closest('[class*="sessionRow"] button') !== null) return false;
    strokeMode = openStateStartMode(open, panelOpen);
  } else {
    strokeMode = "pending";
  }
  trackingPointer = event.pointerId;
  strokeDirectionRtl = null;
  tracking = false;
  startX = event.clientX;
  startY = event.clientY;
  samples = [{ t: event.timeStamp, x: event.clientX }];
  return true;
}
function tryLock(event, direction) {
  const dx = event.clientX - startX;
  const dy = event.clientY - startY;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_PX) return false;
  if (dragMarkYields(event) || floatingWidgetYields(event)) {
    reset();
    return false;
  }
  if (Math.abs(dx) <= Math.abs(dy)) {
    reset();
    return false;
  }
  tracking = true;
  strokePhone = window.matchMedia(PHONE_DRAWER_QUERY).matches;
  lockDrawerOpen = drawerOpen();
  const rtl = direction();
  if (strokeMode === "pending") {
    const rightward = rtl ? dx < 0 : dx > 0;
    if (strokePhone && rightward && !rtl && !lockDrawerOpen && !filesPanelOpen() && openNativeDrawer(true)) {
      releaseTextFocus();
      if (event.target instanceof Element) markStrokeConsumed(event.target);
      reset();
      return false;
    }
    strokeMode = closedStateStrokeMode(rightward);
  }
  if (strokeMode === "files") {
    lockFilesOpen = filesPanelOpen();
    const native = window.__dshNativeRight;
    if (strokePhone && !rtl && !lockDrawerOpen && dx > 0 === lockFilesOpen && native?.(lockFilesOpen, isReducedMotion())) {
      releaseTextFocus();
      if (event.target instanceof Element) markStrokeConsumed(event.target);
      reset();
      return false;
    }
    if (lockDrawerOpen) startFollow();
    else {
      strokeRtl = rtl;
      followDrawer = getRightDrawer();
    }
    markStrokeLocked();
    return true;
  }
  markStrokeLocked();
  startFollow();
  return true;
}
function pushSample(event) {
  samples.push({ t: event.timeStamp, x: event.clientX });
  const cutoff = event.timeStamp - VELOCITY_WINDOW_MS;
  let i = 0;
  while (i < samples.length - 1 && samples[i].t < cutoff) i += 1;
  if (i > 0) samples = samples.slice(i);
}
function endStroke(ctx, event, direction, viewportWidthPx) {
  const wasTracking = tracking;
  const armedOpen = openFollowArmed;
  openFollowArmed = false;
  openFollowRefused = false;
  const filesMode = strokeMode === "files";
  const filesOpenAtLock = lockFilesOpen;
  const rightChanged = filesMode && !lockDrawerOpen && (followDrawer !== getRightDrawer() || filesOpenAtLock !== filesPanelOpen());
  const vel = slidingVelocity(samples, VELOCITY_WINDOW_MS, event.timeStamp);
  const dx = event.clientX - startX;
  const dy = event.clientY - startY;
  reset();
  if (!wasTracking) {
    if (armedOpen) {
      commitFollowClose(ctx);
    }
    return;
  }
  const modal = modalOpen();
  const verdict = modal || rightChanged || !armedOpen && onCooldown() ? "none" : filesMode ? classifyFilesSwipe(
    {
      distanceRatio: FILES_DISTANCE_RATIO,
      velocity: FILES_VELOCITY,
      lockPx: LOCK_PX,
      viewportWidthPx,
      panelOpen: filesOpenAtLock,
      drawerOpen: lockDrawerOpen,
      // The drawer-open cell commits a drawer close, so it keeps the
      // drawer's own close distance (the spec's "┍ identical to
      // today's close").
      drawerCloseDistanceRatio: CLOSE_DISTANCE_RATIO
    },
    { dx, dy, velX: vel },
    direction()
  ) : classifySwipe(
    {
      openDistanceRatio: OPEN_DISTANCE_RATIO,
      closeDistanceRatio: CLOSE_DISTANCE_RATIO,
      openVelocity: OPEN_VELOCITY,
      closeVelocity: CLOSE_VELOCITY,
      lockPx: LOCK_PX,
      viewportWidthPx,
      drawerOpen: lockDrawerOpen
    },
    { dx, dy, velX: vel },
    direction()
  );
  revealDrawerContent();
  if (armedOpen) {
    if (verdict === "open") {
      releaseFollowStyles();
      cooldownUntil = performance.now() + COOLDOWN_MS;
    } else {
      commitFollowClose(ctx);
    }
    if (event.target instanceof Element) markStrokeConsumed(event.target);
    return;
  }
  if (!(event.target instanceof Element)) {
    if (verdict === "close") commitFollowClose(ctx);
    else releaseFollowStyles();
    if (verdict === "files") filesToggleFn();
    return;
  }
  if (verdict === "close") {
    markStrokeConsumed(event.target);
    commitFollowClose(ctx);
    return;
  }
  releaseFollowStyles();
  if (verdict === "open") {
    markStrokeConsumed(event.target);
    ctx.layout.toggleSidebar();
    cooldownUntil = performance.now() + COOLDOWN_MS;
  }
  if (verdict === "files") {
    filesToggleFn();
    try {
      window.DshTavernNative?.haptic?.("threshold");
    } catch {
    }
    markStrokeConsumed(event.target);
    cooldownUntil = performance.now() + COOLDOWN_MS;
  }
  if (filesMode && verdict === "none") {
    markStrokeConsumed(event.target);
  }
}
function markStrokeConsumed(target) {
  const drawer = findDrawer();
  const upTo = drawer !== null && drawer.contains(target) ? drawer : getFrame() ?? null;
  markGestureConsumed(target, CONSUME_WINDOW_MS, upTo);
  consumedEl = target;
}
function reset() {
  trackingPointer = 0;
  tracking = false;
  strokePhone = false;
  samples = [];
  strokeMode = "drawer";
  lockFilesOpen = false;
  clearStrokeLocked();
}
function frameRtl() {
  const frame = getFrame();
  return frame !== null && getComputedStyle(frame).direction === "rtl";
}
function strokeDirection() {
  if (strokeDirectionRtl === null) strokeDirectionRtl = frameRtl();
  return strokeDirectionRtl;
}
function installSidebarSwipe(ctx, filesToggle) {
  installMobileEffect(ctx, "dsh-web-mobile: sidebar swipe gestures", () => {
    filesToggleFn = filesToggle;
    const viewportWidth = () => window.innerWidth || document.documentElement.clientWidth || 0;
    const onPointerDown = (event) => {
      consumedEl = null;
      clearStrokeLocked();
      clearStaleFollowStyles();
      if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
      if (trackingPointer !== 0 && trackingPointer !== event.pointerId) {
        unbindTouchMove();
        abortStroke(ctx);
        return;
      }
      beginStroke(event);
    };
    const onPointerMove = (event) => {
      if (event.pointerId !== trackingPointer) return;
      if (modalOpen() || takeoverActive()) {
        unbindTouchMove();
        abortStroke(ctx);
        return;
      }
      if (!tracking) {
        if (selectionOwnsStroke()) {
          unbindTouchMove();
          reset();
          return;
        }
        if (tryLock(event, strokeDirection)) {
          bindTouchMove();
          pushSample(event);
          applyFollow(ctx, event.clientX - startX, event.clientY - startY);
        }
      } else {
        pushSample(event);
        applyFollow(ctx, event.clientX - startX, event.clientY - startY);
      }
    };
    const onPointerUp = (event) => {
      if (event.pointerId !== trackingPointer) return;
      unbindTouchMove();
      endStroke(ctx, event, strokeDirection, viewportWidth());
    };
    const onPointerCancel = (event) => {
      if (event.pointerId !== trackingPointer) return;
      unbindTouchMove();
      abortStroke(ctx);
    };
    const onClick = (event) => {
      if (consumedEl === null) return;
      if (!(event.target instanceof Element)) return;
      const overlay = event.target.closest(
        '[data-mobile-nav="hit"], [data-mobile-nav="fab"]'
      );
      if (overlay !== null && !overlay.contains(consumedEl)) return;
      if (!consumeIfGestured(event)) return;
      event.stopPropagation();
      event.preventDefault();
      consumedEl = null;
    };
    const onVisibility = () => {
      if (document.hidden) {
        unbindTouchMove();
        abortStroke(ctx);
      }
    };
    const onTouchMove = (event) => {
      if (trackingPointer === 0) return;
      if (event.touches.length !== 1 || !event.cancelable || document.hidden) {
        unbindTouchMove();
        abortStroke(ctx);
        return;
      }
      if (!tracking) return;
      event.preventDefault();
    };
    let touchMoveBound = false;
    const bindTouchMove = () => {
      if (touchMoveBound) return;
      touchMoveBound = true;
      document.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
    };
    const unbindTouchMove = () => {
      if (!touchMoveBound) return;
      touchMoveBound = false;
      document.removeEventListener("touchmove", onTouchMove, { capture: true });
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    document.addEventListener("pointercancel", onPointerCancel, true);
    document.addEventListener("click", onClick, true);
    const onBlur = () => {
      unbindTouchMove();
      abortStroke(ctx);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("pointercancel", onPointerCancel, true);
      document.removeEventListener("click", onClick, true);
      unbindTouchMove();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      if (armRevealRaf !== 0) {
        cancelAnimationFrame(armRevealRaf);
        armRevealRaf = 0;
      }
      abortStroke(ctx, true);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/drawer-close.ts
function isTapWithinSlop(from, to, slopPx) {
  return Math.abs(to.x - from.x) <= slopPx && Math.abs(to.y - from.y) <= slopPx;
}
var TAP_NAV_SLOP_PX = 12;
var touchDownAt = null;
var TAP_CLOSE_NAV_SELECTOR = 'button[data-dsh-taskboard-entry], button[data-dsh-ssh-entry], [class*="newSession"], [class*="sessionRow"], [class*="searchResultRow"], [class*="searchResultWorkspace"], [class*="panelRow"]';
function toggleDrawer(ctx) {
  if (closeDrawerAnimated(ctx)) return;
  const frame = getFrame();
  if (frame !== null && frame.hasAttribute("data-sidebar-collapsed")) {
    openDrawerAfterKeyboard(() => {
      if (window.matchMedia(PHONE_DRAWER_QUERY).matches && !foreignModalOpen() && !getRightDrawer()?.hasAttribute("data-sidebar-right-open") && openNativeDrawer(false, frame)) return;
      drawerOpening();
      if (openDrawerAnimated(ctx)) return;
      ctx.layout.toggleSidebar();
    });
    return;
  }
  ctx.layout.toggleSidebar();
}
function installOverlayInteractions(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: drawer close (Escape + navigate)", () => {
    const toggleSidebar = () => {
      toggleDrawer(ctx);
    };
    const drawerOpen2 = () => {
      const frame = getFrame();
      return frame !== null && !frame.hasAttribute("data-sidebar-collapsed");
    };
    const escapeShouldYield = () => foreignModalOpen() || document.querySelector('body > [role="dialog"]:not([aria-modal="true"])') !== null;
    const onKeyDown = (event) => {
      if (event.key !== "Escape") return;
      if (escapeShouldYield()) return;
      if (drawerOpen2()) toggleSidebar();
    };
    const drawerRoot = () => getDrawer();
    const isDrawerNavTarget = (target) => {
      if (foreignModalOpen()) return false;
      if (!drawerOpen2()) return false;
      if (!(target instanceof Element)) return false;
      const drawer = drawerRoot();
      if (drawer === null || !drawer.contains(target)) return false;
      if (target.closest('[class*="sessionRow"] button') !== null) return false;
      if (target.closest('button[class*="panelRow"][aria-haspopup="menu"]') !== null) return false;
      return target.closest(TAP_CLOSE_NAV_SELECTOR) !== null;
    };
    const shouldCloseOnTapInsideDrawer = (target) => !(target instanceof Element && target.closest("[data-dsha-session-select]") !== null) && isDrawerNavTarget(target);
    let lastTouchNavAt = 0;
    let navSignatureAtArm = "";
    let navObserver = null;
    let navTimer = null;
    const onDrawerDoubleClick = (event) => {
      if (!event.isTrusted) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[class*="sessionRow"] [class*="_title"]') === null) return;
      event.preventDefault();
      event.stopPropagation();
    };
    const selectedRowSignature = () => {
      const selected = drawerRoot()?.querySelector('[role="treeitem"][aria-selected="true"]');
      const title = selected?.querySelector('[class*="_title"]');
      return title?.textContent?.trim() ?? null;
    };
    const disarmNav = () => {
      navObserver?.disconnect();
      navObserver = null;
      if (navTimer !== null) window.clearTimeout(navTimer);
      navTimer = null;
      navSignatureAtArm = "";
    };
    const armNav = () => {
      disarmNav();
      navSignatureAtArm = selectedRowSignature() ?? "";
      const root = drawerRoot();
      if (root === null) return;
      navObserver = new MutationObserver(() => {
        if (!drawerOpen2()) {
          disarmNav();
          return;
        }
        const signature = selectedRowSignature();
        if (signature !== null && signature !== navSignatureAtArm) {
          disarmNav();
          toggleSidebar();
        }
      });
      navObserver.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-selected"]
      });
      navTimer = window.setTimeout(disarmNav, 2e3);
    };
    let touchStartedAt = 0;
    const onDrawerPointerDown = (event) => {
      touchStartedAt = performance.now();
      touchDownAt = event.pointerType === "touch" || event.pointerType === "pen" ? { x: event.clientX, y: event.clientY } : null;
    };
    const onDrawerClick = (event) => {
      const target = event.target;
      if (isStrokeLocked() || consumeIfGestured(event)) return;
      if (target instanceof Element && target.closest('[data-mobile-nav="hit"]') !== null) {
        if (foreignModalOpen()) return;
        if (drawerOpen2()) toggleSidebar();
        else if (window.matchMedia(PHONE_DRAWER_QUERY).matches) {
          event.preventDefault();
          event.stopPropagation();
          getRightDrawer()?.querySelector("[data-sidebar-right-toggle]")?.click();
        }
        return;
      }
      const dshaRow = target instanceof Element ? target.closest('[role="treeitem"][data-dsha-session-select]') : null;
      if (dshaRow !== null && event.detail > 0 && isDrawerNavTarget(target)) {
        if (event.defaultPrevented || touchDownAt !== null && (performance.now() - touchStartedAt >= 500 || !isTapWithinSlop(
          touchDownAt,
          { x: event.clientX, y: event.clientY },
          TAP_NAV_SLOP_PX
        ))) return;
        event.preventDefault();
        event.stopPropagation();
        disarmNav();
        lastTouchNavAt = performance.now();
        dshaRow.dispatchEvent(new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          view: window,
          detail: 0
        }));
        return;
      }
      if (performance.now() - lastTouchNavAt < 500) return;
      if (shouldCloseOnTapInsideDrawer(target)) toggleSidebar();
    };
    const onDrawerPointerUp = (event) => {
      if (isStrokeLocked() || consumeIfGestured(event)) return;
      if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!shouldCloseOnTapInsideDrawer(target)) return;
      const row = target.closest('[role="treeitem"]');
      if (row !== null) {
        lastTouchNavAt = performance.now();
        if (row.getAttribute("aria-selected") === "true") {
          toggleSidebar();
        } else {
          armNav();
        }
        return;
      }
    };
    const onDshaSessionOpen = () => {
      if (drawerOpen2()) toggleSidebar();
    };
    document.addEventListener("dsha-session-open", onDshaSessionOpen);
    document.addEventListener("dblclick", onDrawerDoubleClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("click", onDrawerClick, true);
    document.addEventListener("pointerdown", onDrawerPointerDown, true);
    document.addEventListener("pointerup", onDrawerPointerUp, true);
    return () => {
      disarmNav();
      touchDownAt = null;
      document.removeEventListener("dsha-session-open", onDshaSessionOpen);
      document.removeEventListener("dblclick", onDrawerDoubleClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("click", onDrawerClick, true);
      document.removeEventListener("pointerdown", onDrawerPointerDown, true);
      document.removeEventListener("pointerup", onDrawerPointerUp, true);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/reconciler-adapter.ts
var reconcilerInstalled = false;
var reconcileTasksRegistered = false;
var core = createReconcilerCore({
  requestFrame: (flush) => {
    let id = 0;
    const run = () => {
      id = 0;
      flush();
    };
    id = requestAnimationFrame(run);
    return () => {
      if (id !== 0) cancelAnimationFrame(id);
    };
  }
});
function installReconciler(ctx) {
  if (reconcilerInstalled) return () => {
  };
  reconcilerInstalled = true;
  installMobileEffect(ctx, "dsh-web-mobile: DOM reconciler", () => {
    const observer = new MutationObserver((records) => {
      const keys = /* @__PURE__ */ new Set();
      const inChatFlow = /* @__PURE__ */ new Map();
      for (const record of records) {
        const target = record.target instanceof Element ? record.target : record.target.parentElement;
        if (target === null) continue;
        let inside = inChatFlow.get(target);
        if (inside === void 0) {
          inside = target.closest("[data-chat-flow]") !== null;
          inChatFlow.set(target, inside);
        }
        if (inside) continue;
        keys.add(mutationDirtyKey(record));
      }
      if (keys.size > 0) core.note(keys);
    });
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      // 'style' dropped 2026-12: an attribute record routes by attribute name
      // (core/reconciler-core.ts:50-55), and NO registered task declares 'style'
      // as a scope — every scope is the tree sentinel '*' or a data-* key. So
      // the style records were produced, turned into dirty keys nobody listens
      // for, and cost a MutationRecord per inline write — the drawer writes
      // inline transforms every frame while dragging.
      attributeFilter: [
        "class",
        "data-phase",
        "data-sidebar-collapsed"
      ]
    });
    core.activate();
    return () => {
      observer.disconnect();
      core.deactivate();
    };
  });
  return () => {
    reconcilerInstalled = false;
  };
}
function addReconcilerTask(task) {
  return core.register(task);
}
function registerReconcileTasks(ctx, panelExit) {
  if (reconcileTasksRegistered) return () => {
  };
  reconcileTasksRegistered = true;
  const t = ctx.locale.bind(NS);
  const removeTasks = [
    addReconcilerTask(createDrawerLayerTask(t, () => toggleDrawer(ctx), panelExit)),
    addReconcilerTask(panelExit.task),
    addReconcilerTask(createImageLightboxZoomTask())
  ];
  return () => {
    for (const remove of removeTasks) remove();
    reconcileTasksRegistered = false;
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/viewport-meta.ts
var IOS_MARKER = "data-mobile-nav-ios";
var VIEWPORT_CONTENT = "width=device-width, initial-scale=1, viewport-fit=cover";
var STABLE_VIEWPORT_VAR = "--dsh-web-mobile-vh";
var findViewportMeta = () => document.querySelector('meta[name="viewport"]');
function preserveViewportMeta() {
  let originalViewport = null;
  let observedMeta = null;
  let applying = false;
  const assertViewport = () => {
    const viewport = findViewportMeta();
    if (viewport === null) return;
    if (originalViewport === null) originalViewport = viewport.content;
    if (applying || viewport.content === VIEWPORT_CONTENT) return;
    applying = true;
    viewport.content = VIEWPORT_CONTENT;
    applying = false;
  };
  const metaObserver = new MutationObserver(assertViewport);
  const attachMetaObserver = () => {
    const viewport = findViewportMeta();
    if (viewport === observedMeta) return;
    if (observedMeta !== null) metaObserver.disconnect();
    observedMeta = viewport;
    if (viewport !== null) {
      metaObserver.observe(viewport, { attributes: true, attributeFilter: ["content"] });
    }
  };
  const headObserver = new MutationObserver(() => {
    attachMetaObserver();
    assertViewport();
  });
  headObserver.observe(document.head, { childList: true });
  attachMetaObserver();
  assertViewport();
  return () => {
    metaObserver.disconnect();
    headObserver.disconnect();
    const viewport = findViewportMeta();
    if (viewport !== null && originalViewport !== null && viewport.content === VIEWPORT_CONTENT) {
      viewport.content = originalViewport;
    }
  };
}
function syncStableViewportHeight() {
  const root = document.documentElement;
  let stableVh = 0;
  let stableWidth = 0;
  let stableValue = "";
  let pendingVisible = "";
  let pendingVisibleFrames = 0;
  let pendingVisibleFrame = 0;
  const publishVisible = (value) => {
    root.style.setProperty("--dsha-mobile-visible-vh", value);
    document.dispatchEvent(new CustomEvent(VISIBLE_BAND_EVENT));
  };
  const syncStableViewport = () => {
    const height = window.innerHeight;
    const width = window.innerWidth;
    const visible = window.visualViewport;
    const available = effectiveVisibleHeight();
    const visibleValue = `${available}px`;
    const topValue = `${visible?.offsetTop ?? 0}px`;
    const atRest = pendingVisibleFrames >= 2;
    pendingVisibleFrames = visibleValue === pendingVisible ? pendingVisibleFrames + 1 : 0;
    pendingVisible = visibleValue;
    if ((atRest || pendingVisibleFrames >= 2) && root.style.getPropertyValue("--dsha-mobile-visible-vh") !== visibleValue)
      publishVisible(visibleValue);
    if (pendingVisibleFrames < 2 && pendingVisibleFrame === 0)
      pendingVisibleFrame = requestAnimationFrame(() => {
        pendingVisibleFrame = 0;
        syncStableViewport();
      });
    if (root.style.getPropertyValue("--dsha-mobile-viewport-top") !== topValue)
      root.style.setProperty("--dsha-mobile-viewport-top", topValue);
    if (stableVh === 0 || height > stableVh || width !== stableWidth) {
      stableVh = height;
      stableWidth = width;
      const next = `${height}px`;
      if (next !== stableValue) {
        stableValue = next;
        root.style.setProperty(STABLE_VIEWPORT_VAR, next);
      }
    }
  };
  syncStableViewport();
  window.addEventListener("resize", syncStableViewport);
  window.visualViewport?.addEventListener("resize", syncStableViewport);
  window.visualViewport?.addEventListener("scroll", syncStableViewport);
  return () => {
    window.removeEventListener("resize", syncStableViewport);
    window.visualViewport?.removeEventListener("resize", syncStableViewport);
    window.visualViewport?.removeEventListener("scroll", syncStableViewport);
    if (pendingVisibleFrame !== 0) cancelAnimationFrame(pendingVisibleFrame);
    pendingVisibleFrame = 0;
    root.style.removeProperty("--dsha-mobile-visible-vh");
    root.style.removeProperty("--dsha-mobile-viewport-top");
    stableValue = "";
    root.style.removeProperty(STABLE_VIEWPORT_VAR);
  };
}
function applyIosMarker(isIosWebKit) {
  if (!isIosWebKit) return void 0;
  const root = document.documentElement;
  root.setAttribute(IOS_MARKER, "");
  return () => {
    root.removeAttribute(IOS_MARKER);
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/phone-chrome.ts
var HOST_TOGGLE_SELECTOR = '[data-dsh-responsive-part="sidebar-toggle"]:not([data-mobile-nav])';
var DISMISS_SHADOW_SELECTOR = '[data-mobile-nav="dismiss-shadow"]';
function ensureDismissShadow() {
  if (typeof document === "undefined") return;
  const shadow = document.querySelector(DISMISS_SHADOW_SELECTOR);
  const real = document.querySelector(HOST_TOGGLE_SELECTOR);
  const pane = real?.closest('[data-pane="sidebar"]') ?? null;
  if (real === null || pane === null) {
    shadow?.remove();
    return;
  }
  if (shadow !== null && shadow.parentElement === pane && pane.firstElementChild === shadow) return;
  const element = shadow ?? document.createElement("span");
  if (shadow === null) {
    element.setAttribute("data-mobile-nav", "dismiss-shadow");
    element.setAttribute("data-dsh-responsive-part", "sidebar-toggle");
    element.setAttribute("aria-hidden", "true");
    element.style.setProperty("display", "none", "important");
  }
  pane.insertBefore(element, pane.firstElementChild);
}
function installFrameController() {
  if (frameControllerInstalled) return () => {
  };
  frameControllerInstalled = true;
  let frame = null;
  const removeTask = addReconcilerTask({
    name: "frame-marker",
    scopes: ["*"],
    ensure: () => {
      frame = findFrame();
      if (frame !== null && !frame.hasAttribute("data-mobile-nav")) {
        frame.setAttribute("data-mobile-nav", "frame");
      }
      ensureDismissShadow();
    },
    dispose: () => {
      if (frame !== null) {
        frame.removeAttribute("data-mobile-nav");
      }
      if (typeof document !== "undefined") {
        document.querySelector(DISMISS_SHADOW_SELECTOR)?.remove();
      }
      frame = null;
    }
  });
  const removeHeaderMetrics = addReconcilerTask(createHeaderMetricsTask());
  return () => {
    removeHeaderMetrics();
    removeTask();
    frameControllerInstalled = false;
  };
}
var frameControllerInstalled = false;
function collapseSidebarOnStartup(ctx) {
  let done = false;
  addReconcilerTask({
    name: "collapse-sidebar-on-startup",
    scopes: ["*", "data-sidebar-collapsed"],
    ensure: () => {
      if (done) return;
      const frame = findFrame();
      if (frame === null) return;
      done = true;
      if (frame.hasAttribute("data-sidebar-collapsed")) return;
      ctx.layout.toggleSidebar();
    },
    dispose: () => {
    }
  });
}
function installPhoneChrome(ctx) {
  collapseSidebarOnStartup(ctx);
  installMobileEffect(ctx, "dsh-web-mobile: status bar theme + viewport + zoom guard", () => {
    const themeMeta = document.createElement("meta");
    themeMeta.name = "theme-color";
    const bodyBg = () => getComputedStyle(document.body).backgroundColor;
    const cssSupports = typeof CSS !== "undefined" && typeof CSS.supports === "function" ? (condition) => CSS.supports(condition) : null;
    themeMeta.content = bodyBg();
    if (themeMeta.parentElement === null) document.head.appendChild(themeMeta);
    const observer = new MutationObserver(() => {
      themeMeta.content = bodyBg();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme"] });
    const stopViewportMeta = preserveViewportMeta();
    const stopIosMarker = applyIosMarker(detectIosWebKit(navigator, cssSupports));
    const stopStableViewport = syncStableViewportHeight();
    return () => {
      stopStableViewport();
      observer.disconnect();
      stopViewportMeta();
      themeMeta.remove();
      stopIosMarker?.();
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/right-drawer-marker.ts
var VISIBLE_PANEL = '[data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]:not([hidden], [hidden] *)';
var PANEL = "[data-sidebar-right-panel]";
var RIGHT_COLUMN = "[data-rightbar-col]";
var MARKER = "data-mobile-nav-right-open";
var STATE_ATTRIBUTES = ["data-sidebar-right-open", "data-sidebar-right-panel", "hidden"];
function installRightDrawerMarker(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: right drawer marker", () => {
    const sync = () => {
      const frame = getFrame();
      if (frame === null) return;
      const root = document.querySelector(RIGHT_COLUMN) ?? document;
      const open = root.querySelector(VISIBLE_PANEL) !== null;
      if (open) {
        if (!frame.hasAttribute(MARKER)) frame.setAttribute(MARKER, "");
      } else if (frame.hasAttribute(MARKER)) frame.removeAttribute(MARKER);
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "attributes") {
          sync();
          return;
        }
        for (const node of [...record.addedNodes, ...record.removedNodes]) {
          if (node instanceof Element && (node.matches(PANEL) || node.querySelector(PANEL) !== null)) {
            sync();
            return;
          }
        }
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: STATE_ATTRIBUTES
    });
    sync();
    return () => {
      observer.disconnect();
      getFrame()?.removeAttribute(MARKER);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/drawer-open-marker.ts
var MARKER2 = "data-mobile-nav-drawer-open";
var COLLAPSED = "data-sidebar-collapsed";
function installDrawerOpenMarker(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: drawer open marker", () => {
    const sync = () => {
      const frame = getFrame();
      if (frame === null) return;
      const body = document.body;
      if (body === void 0 || body === null) return;
      const open = !frame.hasAttribute(COLLAPSED);
      if (open) {
        if (!body.hasAttribute(MARKER2)) body.setAttribute(MARKER2, "");
      } else if (body.hasAttribute(MARKER2)) body.removeAttribute(MARKER2);
    };
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target === getFrame()) {
          sync();
          return;
        }
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [COLLAPSED],
      subtree: true
    });
    sync();
    return () => {
      observer.disconnect();
      document.body?.removeAttribute(MARKER2);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/selection-chrome.ts
var SELECTING_ATTR = "data-mobile-nav-selecting";
function selectionLivesInConversation() {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  const node = selection.anchorNode;
  if (node === null) return false;
  const element = node instanceof HTMLElement ? node : node.parentElement;
  if (element === null) return false;
  if (element.closest("[data-composer-card]") !== null) return false;
  return element.closest("[data-phase]") !== null;
}
function installSelectionChromeYield(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: selection chrome yield", () => {
    if (typeof document === "undefined") return void 0;
    const root = document.documentElement;
    const sync = () => {
      const wanted = selectionLivesInConversation();
      if (wanted === root.hasAttribute(SELECTING_ATTR)) return;
      if (wanted) root.setAttribute(SELECTING_ATTR, "");
      else root.removeAttribute(SELECTING_ATTR);
    };
    document.addEventListener("selectionchange", sync);
    sync();
    return () => {
      document.removeEventListener("selectionchange", sync);
      root.removeAttribute(SELECTING_ATTR);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/composer-keyboard-guard.ts
var COMPOSER_CARD_SELECTOR = "[data-composer-card]";
var COMPOSER_INPUT_SELECTOR = "[data-composer-input]";
var COMPOSER_CONTROL_SELECTOR = 'button, [role="button"], [role="option"], [role="menuitem"], [role="combobox"], [aria-haspopup], select, a[href], label, input';
var SHADOW_MARKER = "data-mobile-nav-focus-shadow";
var KEYBOARD_MIN_PX2 = 120;
function keyboardUp() {
  const stable = Number.parseFloat(document.documentElement.style.getPropertyValue("--dsh-web-mobile-vh"));
  const base = Number.isFinite(stable) && stable > 0 ? stable : window.innerHeight;
  const visible = effectiveVisibleHeight();
  return base - visible > KEYBOARD_MIN_PX2;
}
function installComposerKeyboardGuard(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: composer keyboard guard", () => {
    const ios = detectIosWebKit(navigator, typeof CSS !== "undefined" && typeof CSS.supports === "function" ? CSS.supports.bind(CSS) : null);
    const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    if (!ios && !coarse) {
      return void 0;
    }
    let shadowTimer = 0;
    const restore2 = () => {
      window.clearTimeout(shadowTimer);
      shadowTimer = 0;
      const el = document.querySelector(`[${SHADOW_MARKER}]`);
      if (el === null) return;
      el.removeAttribute(SHADOW_MARKER);
      const shadowed = el;
      if (Object.prototype.hasOwnProperty.call(el, "focus")) delete shadowed.focus;
    };
    const onPointerDown = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (typeof target.closest !== "function") return;
      const card = target.closest(COMPOSER_CARD_SELECTOR);
      if (card === null) return;
      const editor = card.querySelector(COMPOSER_INPUT_SELECTOR);
      if (editor === null) return;
      if (target.closest(COMPOSER_INPUT_SELECTOR) !== null) {
        restore2();
        return;
      }
      const control = target.closest(COMPOSER_CONTROL_SELECTOR);
      if (control === null || !card.contains(control)) {
        restore2();
        return;
      }
      restore2();
      if (document.activeElement === editor && !keyboardUp()) editor.blur();
      editor.setAttribute(SHADOW_MARKER, "");
      Object.defineProperty(editor, "focus", {
        configurable: true,
        writable: true,
        value: function swallowedFocus() {
        }
      });
      window.clearTimeout(shadowTimer);
      shadowTimer = window.setTimeout(restore2, 700);
    };
    const onFocusIn = (event) => {
      if (shadowTimer === 0) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest(COMPOSER_INPUT_SELECTOR) === null) return;
      target.blur();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("touchstart", onPointerDown, { capture: true, passive: true });
    document.addEventListener("mousedown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("touchstart", onPointerDown, { capture: true });
      document.removeEventListener("mousedown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      restore2();
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/composer-clearance.ts
var SCROLL_CHANNEL_TOLERANCE_PX = 24;
var TIGHT_ENTER_PX = 1;
function composerOccludedPx(band) {
  const { visibleHeight, headerBottom, seatHeight, seatBottom, scrollY, offsetTop } = band;
  for (const value of [visibleHeight, headerBottom, seatHeight, seatBottom, scrollY, offsetTop]) {
    if (!Number.isFinite(value)) return 0;
  }
  if (Math.abs(scrollY - offsetTop) > SCROLL_CHANNEL_TOLERANCE_PX) return 0;
  const visible = Math.max(0, visibleHeight);
  const seatTop = Math.max(0, visible - Math.max(0, seatHeight));
  const underHeader = Math.max(0, headerBottom - seatTop);
  const belowBand = Math.max(0, seatBottom - visible);
  return underHeader + belowBand;
}
function nextComposerTight(previous, occludedPx) {
  if (!Number.isFinite(occludedPx)) return false;
  return previous ? occludedPx > 0 : occludedPx >= TIGHT_ENTER_PX;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/composer-clearance.ts
var TIGHT_MARKER = "data-mobile-nav-composer-tight";
var SEAT_SELECTOR = '[class*="_composerSeat"]';
var HEADER_SELECTOR2 = 'header:has([class*="_headerLeading"])';
function installComposerClearance(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: composer clearance", () => {
    let tight = false;
    let fullHeight = 0;
    let frame = 0;
    const clear = () => {
      tight = false;
      fullHeight = 0;
      getFrame()?.removeAttribute(TIGHT_MARKER);
    };
    const measure = () => {
      frame = 0;
      const host = getFrame();
      if (host === null) {
        clear();
        return;
      }
      const seat = host.querySelector(SEAT_SELECTOR);
      const header = host.querySelector(HEADER_SELECTOR2);
      const rect = seat?.getBoundingClientRect() ?? null;
      if (seat === null || header === null || rect === null || rect.width === 0 || rect.height === 0) {
        clear();
        return;
      }
      if (!tight) fullHeight = rect.height;
      const viewport = window.visualViewport;
      const occluded = composerOccludedPx({
        visibleHeight: effectiveVisibleHeight(),
        headerBottom: header.getBoundingClientRect().bottom,
        seatHeight: fullHeight > 0 ? fullHeight : rect.height,
        seatBottom: rect.bottom,
        scrollY: window.scrollY,
        offsetTop: viewport?.offsetTop ?? 0
      });
      tight = nextComposerTight(tight, occluded);
      if (tight) {
        if (!host.hasAttribute(TIGHT_MARKER)) host.setAttribute(TIGHT_MARKER, "");
      } else if (host.hasAttribute(TIGHT_MARKER)) {
        host.removeAttribute(TIGHT_MARKER);
      }
    };
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    document.addEventListener("focusin", schedule, true);
    document.addEventListener("focusout", schedule, true);
    schedule();
    return () => {
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      document.removeEventListener("focusin", schedule, true);
      document.removeEventListener("focusout", schedule, true);
      if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      clear();
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/document-scroll-lock.ts
function installDocumentScrollLock(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: document scroll lock", () => {
    const nativeScrollBy = window.scrollBy.bind(window);
    const nativeScrollTo = window.scrollTo.bind(window);
    const refuse = () => {
      if (window.scrollX !== 0 || window.scrollY !== 0) nativeScrollTo(0, 0);
    };
    const patchedScrollBy = ((...args) => {
      void args;
      refuse();
    });
    const patchedScrollTo = ((...args) => {
      void args;
      refuse();
    });
    const pin = () => {
      if (window.scrollX !== 0 || window.scrollY !== 0) nativeScrollTo(0, 0);
    };
    const onDocumentScroll = (event) => {
      const target = event.target;
      if (target !== document && target !== document.documentElement && target !== document.body) return;
      pin();
    };
    window.scrollBy = patchedScrollBy;
    window.scrollTo = patchedScrollTo;
    window.addEventListener("scroll", pin, { passive: true });
    document.addEventListener("scroll", onDocumentScroll, true);
    pin();
    return () => {
      window.scrollBy = nativeScrollBy;
      window.scrollTo = nativeScrollTo;
      window.removeEventListener("scroll", pin);
      document.removeEventListener("scroll", onDocumentScroll, true);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/question-fullscreen.ts
var HOST_CARD_HEIGHT_RATIO = 0.6;
var HOST_CARD_HEIGHT_CAP_PX = 520;
var ANSWER_FIELD_MARGIN_PX = 8;
var USELESS = { reservePx: 0, bandPx: 0 };
function questionBandPx(input) {
  const { visibleHeight, headerHeight, frameBottom, seatBottom, framePadding } = input;
  for (const value of [visibleHeight, headerHeight, frameBottom, seatBottom, framePadding]) {
    if (!Number.isFinite(value)) return USELESS;
  }
  if (visibleHeight <= 0 || headerHeight < 0) return USELESS;
  const belowSeatPx = Math.max(0, visibleHeight - seatBottom);
  const belowFramePx = Math.max(0, seatBottom - frameBottom);
  const reservePx = belowSeatPx + belowFramePx + Math.max(0, framePadding);
  const bandPx = Math.max(0, visibleHeight - headerHeight - reservePx);
  return { reservePx, bandPx };
}
function hostCardHeightPx(visibleHeight) {
  if (!Number.isFinite(visibleHeight) || visibleHeight <= 0) return 0;
  return Math.min(visibleHeight * HOST_CARD_HEIGHT_RATIO, HOST_CARD_HEIGHT_CAP_PX);
}
function nextQuestionFull(previous, requested, bandPx, hostDefaultPx) {
  if (!requested) return false;
  if (!Number.isFinite(bandPx) || bandPx <= 0) return false;
  if (previous) return true;
  if (!Number.isFinite(hostDefaultPx) || hostDefaultPx <= 0) return true;
  return bandPx > hostDefaultPx;
}
function answerFieldScrollTop(view) {
  const {
    fieldTop,
    fieldBottom,
    bodyTop,
    bodyBottom,
    scrollTop,
    scrollHeight,
    clientHeight,
    visibleTop,
    visibleBottom
  } = view;
  for (const value of [fieldTop, fieldBottom, bodyTop, bodyBottom, scrollTop, scrollHeight, clientHeight]) {
    if (!Number.isFinite(value)) return scrollTop;
  }
  const top = visibleTop === void 0 || !Number.isFinite(visibleTop) ? bodyTop : Math.max(bodyTop, visibleTop);
  const bottom = visibleBottom === void 0 || !Number.isFinite(visibleBottom) ? bodyBottom : Math.min(bodyBottom, visibleBottom);
  if (bottom - top < 1) return scrollTop;
  const max = Math.max(0, scrollHeight - clientHeight);
  const room = Math.max(0, bottom - top);
  const margin = Math.min(ANSWER_FIELD_MARGIN_PX, room / 2);
  let next = scrollTop;
  if (fieldTop < top + margin) next = scrollTop - (top + margin - fieldTop);
  else if (fieldBottom > bottom - margin) next = scrollTop + (fieldBottom - (bottom - margin));
  return Math.min(Math.max(next, 0), max);
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/question-fullscreen.ts
var FULL_MARKER = "data-mobile-nav-question-full";
var RESERVE_VAR = "--dsha-mobile-question-reserve";
var BUTTON_MARKER = "question-expand";
var CARD_FRAME_SELECTOR = '[class*="Mbwy4a_frame"]';
var HEADER_ACTIONS_SELECTOR = '[class*="Mbwy4a_headerActions"]';
var CARD_BODY_SELECTOR = '[class*="Mbwy4a_body"]';
var ANSWER_FIELD_SELECTOR = '[class*="Mbwy4a_fieldInput"]';
var SEAT_SELECTOR2 = '[class*="_composerSeat"]';
var VISIBLE_VH_VAR = "--dsha-mobile-visible-vh";
var HEADER_H_VAR = "--mobile-nav-header-h";
var ICONS = [
  '<svg class="dsh-web-mobile-question-expand" viewBox="0 0 16 16" fill="none" aria-hidden="true">',
  '<path d="M6 2H2v4M10 2h4v4M6 14H2v-4M10 14h4v-4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  "</svg>",
  '<svg class="dsh-web-mobile-question-collapse" viewBox="0 0 16 16" fill="none" aria-hidden="true">',
  '<path d="M2 6h4V2M14 6h-4V2M2 10h4v4M14 10h-4v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  "</svg>"
].join("");
var readVarPx = (name) => {
  const raw = document.documentElement.style.getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : Number.NaN;
};
function installQuestionFullscreen(ctx) {
  const t = ctx.locale.bind(NS);
  installMobileEffect(ctx, "dsh-web-mobile: question fullscreen", () => {
    let requested = false;
    let armed = false;
    let button = null;
    let published = null;
    let reserveText = "";
    let frame = 0;
    let seatCache = null;
    let cardCache = null;
    const composerSeat = (host) => {
      if (seatCache !== null && seatCache.isConnected && host.contains(seatCache)) return seatCache;
      seatCache = host.querySelector(SEAT_SELECTOR2);
      return seatCache;
    };
    const cardFrame = () => {
      const host = getFrame();
      if (host === null) return null;
      const seat = composerSeat(host);
      const scope = seat ?? host;
      if (cardCache !== null && cardCache.isConnected && scope.contains(cardCache)) return cardCache;
      cardCache = scope.querySelector(CARD_FRAME_SELECTOR);
      return cardCache;
    };
    const label = () => t(armed ? "questionCollapse" : "questionExpand");
    const syncButton = () => {
      if (button === null) return;
      const text = label();
      if (button.getAttribute("aria-label") !== text) {
        button.setAttribute("aria-label", text);
        button.title = text;
      }
      const expanded = armed ? "true" : "false";
      if (button.getAttribute("aria-expanded") !== expanded) {
        button.setAttribute("aria-expanded", expanded);
      }
    };
    const clear = () => {
      requested = false;
      armed = false;
      if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      const host = getFrame();
      if (host !== null && host.hasAttribute(FULL_MARKER)) host.removeAttribute(FULL_MARKER);
      published?.style.removeProperty(RESERVE_VAR);
      published = null;
      reserveText = "";
      syncButton();
    };
    const keepAnswerVisible = () => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !active.matches(ANSWER_FIELD_SELECTOR)) return;
      const cardEl = active.closest('[class*="Mbwy4a_card"]');
      const bodyEl = active.closest(CARD_BODY_SELECTOR);
      const body = cardEl !== null && cardEl.scrollHeight > cardEl.clientHeight + 1 ? cardEl : bodyEl;
      if (body === null) return;
      const pinned = body === cardEl ? cardEl.querySelector(':scope > [class*="Mbwy4a_footer"]') : null;
      const field = active;
      const fieldRect = field.getBoundingClientRect();
      const box = body.getBoundingClientRect();
      const pinnedTop = pinned?.getBoundingClientRect().top ?? Number.NaN;
      const bodyRect = { top: box.top, bottom: Number.isFinite(pinnedTop) ? Math.min(box.bottom, pinnedTop) : box.bottom };
      const visual = window.visualViewport;
      const visibleTop = visual?.offsetTop ?? Number.NaN;
      const visibleBottom = visual === null || visual === void 0 ? Number.NaN : visual.offsetTop + visual.height;
      const next = answerFieldScrollTop({
        fieldTop: fieldRect.top,
        fieldBottom: fieldRect.bottom,
        bodyTop: bodyRect.top,
        bodyBottom: bodyRect.bottom,
        scrollTop: body.scrollTop,
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight,
        visibleTop,
        visibleBottom
      });
      if (Math.abs(next - body.scrollTop) >= 1) body.scrollTop = next;
    };
    const measure = () => {
      frame = 0;
      const host = getFrame();
      const card = cardFrame();
      if (host === null || card === null) {
        clear();
        return;
      }
      const seat = host.querySelector(SEAT_SELECTOR2);
      const cardRect = card.getBoundingClientRect();
      const seatRect = seat?.getBoundingClientRect() ?? null;
      const style = getComputedStyle(card);
      const visible = readVarPx(VISIBLE_VH_VAR);
      const band = questionBandPx({
        visibleHeight: visible,
        headerHeight: readVarPx(HEADER_H_VAR),
        frameBottom: cardRect.bottom,
        seatBottom: seatRect === null ? Number.NaN : seatRect.bottom,
        framePadding: Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
      });
      const next = nextQuestionFull(armed, requested, band.bandPx, hostCardHeightPx(visible));
      const nextReserve = `${Math.round(band.reservePx)}px`;
      if (published !== card) {
        published?.style.removeProperty(RESERVE_VAR);
        published = card;
        reserveText = "";
      }
      if (reserveText !== nextReserve) {
        reserveText = nextReserve;
        card.style.setProperty(RESERVE_VAR, nextReserve);
      }
      if (next !== host.hasAttribute(FULL_MARKER)) {
        if (next) host.setAttribute(FULL_MARKER, "");
        else host.removeAttribute(FULL_MARKER);
      }
      armed = next;
      syncButton();
      if (!armed) requested = false;
    };
    const schedule = () => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        keepAnswerVisible();
        if (requested) measure();
      });
    };
    const onClick = () => {
      requested = !armed;
      if (frame !== 0) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      measure();
      if (!armed) requested = false;
    };
    const ensureButton = (card) => {
      const actions = card.querySelector(HEADER_ACTIONS_SELECTOR);
      if (actions === null) return;
      if (button === null) {
        const element = document.createElement("button");
        element.type = "button";
        element.dataset.mobileNav = BUTTON_MARKER;
        element.innerHTML = ICONS;
        element.addEventListener("click", onClick);
        button = element;
      }
      if (button.parentElement !== actions) {
        actions.insertBefore(button, actions.lastElementChild);
      }
      syncButton();
    };
    const task = {
      name: "question-fullscreen",
      scopes: ["*"],
      ensure: () => {
        const card = cardFrame();
        if (card === null) {
          clear();
          return;
        }
        if (card.querySelector(CARD_BODY_SELECTOR) === null) {
          button?.remove();
          clear();
          return;
        }
        ensureButton(card);
        if (requested) schedule();
      },
      dispose: () => {
        clear();
        if (button !== null) {
          button.removeEventListener("click", onClick);
          button.remove();
          button = null;
        }
      }
    };
    const removeTask = addReconcilerTask(task);
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    document.addEventListener(VISIBLE_BAND_EVENT, schedule);
    document.addEventListener("focusin", schedule, true);
    document.addEventListener("focusout", schedule, true);
    schedule();
    return () => {
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      document.removeEventListener(VISIBLE_BAND_EVENT, schedule);
      document.removeEventListener("focusin", schedule, true);
      document.removeEventListener("focusout", schedule, true);
      removeTask();
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/chat-jump.ts
var STEP_TOLERANCE_PX = 8;
function pickStepRow(offsets, step) {
  if (step === "prev") {
    for (let index = offsets.length - 1; index >= 0; index -= 1) {
      const offset = offsets[index];
      if (offset !== void 0 && offset < -STEP_TOLERANCE_PX) return index;
    }
    return -1;
  }
  for (let index = 0; index < offsets.length; index += 1) {
    const offset = offsets[index];
    if (offset !== void 0 && offset > STEP_TOLERANCE_PX) return index;
  }
  return -1;
}
function landingScrollTop(scrollTop, rowTop, bandTop, inset) {
  return Math.max(0, scrollTop + (rowTop - bandTop) - inset);
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/chat-jump-history.ts
var FLOW_ROW = "[data-chat-flow-key]";
var USER_ROW = '[data-chat-flow-kind="user"]:not([hidden]):not([hidden] *)';
function firstPromptCommitted(binding, row) {
  const window2 = binding.eventSource?.getSnapshot();
  if (window2?.hasMore !== false) return void 0;
  const first = window2.entries.find(({ type, event }) => type === "event" && event.type === "user/message" && event.surfaceOp === "append" && event.data?.source?.kind === "user");
  const id = first?.event.data?.id;
  return typeof id === "string" ? row?.dataset.chatNodeKey === `13:input-message${id}` : void 0;
}
async function loadChatJumpPage(binding, flow, signal, timeout, inFlight, toStart) {
  const { session } = binding;
  const head = (selector) => flow.querySelector(selector)?.dataset.chatFlowKey;
  const before = head(FLOW_ROW);
  if (signal.aborted || !before || timeout <= 0 || inFlight.has(session)) return false;
  const beforeUser = head(USER_ROW);
  const prepended = (selector, previous) => {
    const key = head(selector);
    return Boolean(key && key !== previous && flow.querySelector(`${selector}[data-chat-flow-key="${CSS.escape(previous)}"]`));
  };
  inFlight.add(session);
  let settled = false;
  const loading = Promise.resolve().then(() => session.loadOlder());
  try {
    return await new Promise((resolve) => {
      let loaded = false;
      const finish = (progress) => {
        observer.disconnect();
        window.clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        resolve(progress);
      };
      const abort = () => finish(false);
      const check = () => {
        if (!loaded) return;
        const confirmed = toStart ? firstPromptCommitted(binding, flow.querySelector(USER_ROW)) : void 0;
        if (confirmed ?? (prepended(FLOW_ROW, before) || Boolean(beforeUser && prepended(USER_ROW, beforeUser)))) finish(true);
      };
      const observer = new MutationObserver(check);
      observer.observe(flow, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-chat-flow-key", "data-chat-node-key", "hidden"] });
      const timer = window.setTimeout(abort, timeout);
      signal.addEventListener("abort", abort, { once: true });
      void loading.then(() => {
        settled = loaded = true;
        check();
      }, (error) => {
        settled = true;
        if (!signal.aborted) console.warn("[dsh-web-mobile] chat jump history load failed", error);
        finish(false);
      });
    });
  } finally {
    const unlock = () => {
      inFlight.delete(session);
    };
    if (settled) unlock();
    else void loading.then(unlock, unlock);
  }
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/chat-jump.ts
var SCROLLER = "[data-conversation-scroll]";
var HEADER = '[data-mobile-nav="frame"] [data-phase] header';
var SEAT = "[data-composer-seat]";
var CHAT_FLOW = "[data-chat-flow]";
var REPLY = '[data-chat-flow-kind="assistant-step"]:not([data-chat-group-part="reasoning"], [hidden], [hidden] *)';
var TO_BOTTOM = 'button[class*="_toBottom"]';
var LANDING_INSET = 6;
var GESTURE_START_MS = 250;
var HIDE_AFTER_MS = 1600;
var REFRESH_MS = 120;
var PAGE_WAIT_MS = 2500;
var HISTORY_WAIT_MS = 15e3;
var ICONS2 = {
  top: "M3.5 7.5 8 3l4.5 4.5M3.5 13 8 8.5l4.5 4.5",
  prev: "M3.5 10.25 8 5.75l4.5 4.5",
  next: "M3.5 5.75 8 10.25l4.5-4.5",
  bottom: "M3.5 3 8 7.5l4.5-4.5M3.5 8.5 8 13l4.5-4.5"
};
var rowsOf = (element) => [...element.querySelectorAll(USER_ROW)];
var topOf = (element) => element.getBoundingClientRect().top;
var bandTopOf = (element) => topOf(element) + (parseFloat(getComputedStyle(element).paddingTop) || 0);
var maxScroll = (element) => Math.max(0, element.scrollHeight - element.clientHeight);
var atTail = (element) => maxScroll(element) - element.scrollTop < 1;
var sessionIdOf = (element) => element.closest("[data-conversation-content]")?.dataset.conversationSession;
function installChatJump(ctx) {
  const t = ctx.locale.bind(NS);
  const requests = /* @__PURE__ */ new WeakSet();
  const unconfirmedFirst = /* @__PURE__ */ new WeakMap();
  installMobileEffect(ctx, "dsh-web-mobile: chat jump", (mobile) => {
    const motionQuery = reducedMotionQuery();
    const reduced = () => isReducedMotion() || motionQuery?.matches === true;
    let scroller = null;
    let flow = null;
    let owner;
    let cluster = null;
    let buttons = [];
    let paging = null;
    let view = new AbortController();
    let selection = null;
    let cue = null;
    let tailFrame = 0;
    let tailPending = 0;
    let hideTimer = 0;
    let gestureAt = -Infinity;
    let manualScroll = false;
    let touchStart;
    let lastRefreshAt = -Infinity;
    let lastVisibleScroll = 0;
    const ownsFlow = (element) => element === scroller && flow !== null && flow.isConnected && element.contains(flow) && !flow.closest("[hidden]") && sessionIdOf(element) === owner;
    const bindingOf = (element) => {
      const id = sessionIdOf(element);
      return id ? ctx.sessions.binding(id) : void 0;
    };
    const stepRows = (element, rows) => {
      const key = selection?.key;
      const index = key ? rows.findIndex((row) => row.dataset.chatFlowKey === key) : -1;
      if (index >= 0) return { prev: rows[index - 1], next: rows[index + 1] };
      const top = bandTopOf(element);
      const offsets = rows.map((row) => topOf(row) - top);
      return { prev: rows[pickStepRow(offsets, "prev")], next: rows[pickStepRow(offsets, "next")] };
    };
    const syncButtons = (element, rows) => {
      const { prev, next } = stepRows(element, rows);
      const hasMore = bindingOf(element)?.session.getSnapshot().hasMore === true;
      const busy = paging !== null;
      const disabled = [
        busy || rows.length === 0,
        busy || rows.length === 0 || !hasMore && !prev,
        busy || !next || selection === null && atTail(element),
        busy
      ];
      buttons.forEach((button, index) => {
        button.disabled = disabled[index] === true;
      });
    };
    const setShown = (shown) => {
      if (cluster === null || cluster.inert === !shown) return;
      cluster.inert = !shown;
      cluster.dataset.mobileNavShown = shown ? "1" : "0";
    };
    let bandHeight = 0;
    const fitsNow = () => {
      const element = scroller;
      if (!element || !cluster || !flow) return false;
      const clearance = cluster.offsetHeight / 2 + 6;
      return ownsFlow(element) && bandHeight >= clearance * 2 && Boolean(flow.querySelector(USER_ROW)) && maxScroll(element) > 1;
    };
    const applyFits = (fits) => {
      cluster?.toggleAttribute("data-mobile-nav-available", fits);
      if (!fits) setShown(false);
    };
    const measure = () => {
      const element = scroller;
      const host = cluster?.parentElement;
      if (!element || !cluster || !host || !flow) return;
      const viewportTop = viewport?.offsetTop ?? 0;
      const top = Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? bandTopOf(element));
      const bottom = Math.min(
        viewportTop + (viewport?.height ?? window.innerHeight),
        element.getBoundingClientRect().bottom,
        seat?.getBoundingClientRect().top ?? top
      );
      bandHeight = Math.max(0, bottom - top);
      const clearance = cluster.offsetHeight / 2 + 6;
      const fits = ownsFlow(element) && bandHeight >= clearance * 2 && Boolean(flow.querySelector(USER_ROW)) && maxScroll(element) > 1;
      applyFits(fits);
      if (!fits) return;
      const center = Math.min(bottom - clearance, Math.max(top + clearance, top + (bottom - top) * 0.7));
      const next = `${center - host.getBoundingClientRect().top - host.clientTop}px`;
      if (cluster.style.top !== next) cluster.style.top = next;
    };
    const viewport = window.visualViewport;
    let measureTimer = 0;
    const scheduleMeasure = () => {
      if (measureTimer !== 0) window.clearTimeout(measureTimer);
      measureTimer = window.setTimeout(() => {
        measureTimer = 0;
        measure();
      }, 120);
    };
    const resize = new ResizeObserver((entries) => {
      const onlyFlow = entries.length > 0 && entries.every((entry) => entry.target === flow);
      if (onlyFlow) {
        const fits = fitsNow();
        const wasAvailable = cluster?.hasAttribute("data-mobile-nav-available") === true;
        applyFits(fits);
        if (fits && !wasAvailable) measure();
        return;
      }
      scheduleMeasure();
    });
    let seat = null;
    let header = null;
    const refreshHide = () => {
      hideTimer = 0;
      if (paging !== null) return;
      const wait = HIDE_AFTER_MS - (performance.now() - lastVisibleScroll);
      if (wait > 0) hideTimer = window.setTimeout(refreshHide, wait);
      else {
        manualScroll = false;
        setShown(false);
      }
    };
    const keepVisible = () => {
      lastVisibleScroll = performance.now();
      if (hideTimer === 0) hideTimer = window.setTimeout(refreshHide, HIDE_AFTER_MS);
    };
    const stopMotion = () => {
      const element = scroller;
      if (selection && element && ownsFlow(element)) element.scrollTo({ top: element.scrollTop, behavior: "instant" });
      selection = null;
      cue?.cancel();
      cue = null;
      if (tailFrame) cancelAnimationFrame(tailFrame);
      tailPending = tailFrame = 0;
    };
    const cueRow = (row) => {
      cue?.cancel();
      if (!reduced()) cue = row.animate([{ opacity: 0.65 }, { opacity: 1 }], { duration: 230, easing: "ease-out" });
    };
    const cueTail = () => {
      const element = scroller;
      if (!element || !flow || !ownsFlow(element) || performance.now() >= tailPending || !atTail(element)) return;
      tailPending = 0;
      const row = [...flow.querySelectorAll(REPLY)].reverse().find((reply) => reply.offsetHeight > 0);
      if (!row) return;
      const { top, bottom } = row.getBoundingClientRect();
      const bandTop = bandTopOf(element);
      if (top < bandTop + bandHeight && bottom > bandTop) cueRow(row);
    };
    const land = (element, row, paged = false) => {
      const current = element.scrollTop;
      const top = Math.min(maxScroll(element), landingScrollTop(current, topOf(row), bandTopOf(element), LANDING_INSET));
      const distance = Math.abs(top - current);
      if (distance <= 1) {
        stopMotion();
        if (paged) cueRow(row);
        return;
      }
      gestureAt = -Infinity;
      manualScroll = false;
      const smooth = !paged && distance <= bandHeight && !reduced();
      cue?.cancel();
      selection = smooth ? { key: row.dataset.chatFlowKey, top } : null;
      element.scrollTo({ top, behavior: smooth ? "smooth" : "instant" });
      if (!smooth && (paged || distance > bandHeight)) cueRow(row);
    };
    const jump = async (direction) => {
      const element = scroller;
      const chat = flow;
      if (!element || !chat || paging !== null || !ownsFlow(element)) return;
      keepVisible();
      if (direction === "bottom") {
        const button = element.querySelector(TO_BOTTOM);
        if (!button) return;
        gestureAt = -Infinity;
        manualScroll = false;
        selection = null;
        cue?.cancel();
        button.click();
        tailPending = performance.now() + HIDE_AFTER_MS;
        if (tailFrame) cancelAnimationFrame(tailFrame);
        tailFrame = requestAnimationFrame(() => {
          tailFrame = 0;
          cueTail();
        });
        return;
      }
      tailPending = 0;
      const rows = rowsOf(chat);
      const first = rows[0];
      if (!first) return;
      const binding = bindingOf(element);
      const session = binding?.session, anchorKey = first.dataset.chatFlowKey;
      const atStart = direction === "top" && binding && session?.getSnapshot().hasMore === false && !requests.has(session) && (firstPromptCommitted(binding, first) ?? anchorKey !== unconfirmedFirst.get(session));
      const target = direction === "top" ? atStart ? first : void 0 : stepRows(element, rows)[direction];
      if (target) {
        land(element, target);
        syncButtons(element, rows);
        return;
      }
      if (direction === "next" || !binding || !session?.getSnapshot().hasMore || session.getSnapshot().loadingOlder || requests.has(session)) return;
      stopMotion();
      const ticket = new AbortController(), { signal } = ticket;
      const stillHere = () => mobile.matches && !signal.aborted && paging === ticket && flow === chat && ownsFlow(element) && bindingOf(element)?.session === session;
      paging = ticket;
      syncButtons(element, rows);
      const deadline = performance.now() + HISTORY_WAIT_MS;
      try {
        while (stillHere()) {
          const left = Math.min(direction === "top" ? HISTORY_WAIT_MS : PAGE_WAIT_MS, deadline - performance.now());
          unconfirmedFirst.set(session, chat.querySelector(USER_ROW)?.dataset.chatFlowKey);
          if (!await loadChatJumpPage(binding, chat, signal, left, requests, direction === "top") || !stillHere()) return;
          unconfirmedFirst.delete(session);
          const loaded = rowsOf(chat);
          const previous = direction === "prev" ? loaded[loaded.findIndex((row) => row.dataset.chatFlowKey === anchorKey) - 1] : void 0;
          const hasMore = session.getSnapshot().hasMore;
          const destination = previous ?? (direction === "top" && !hasMore ? loaded[0] : void 0);
          if (destination) {
            land(element, destination, true);
            return;
          }
          if (!hasMore) return;
        }
      } finally {
        if (paging === ticket) {
          paging = null;
          if (ownsFlow(element)) {
            syncButtons(element, rowsOf(chat));
            keepVisible();
          }
        }
      }
    };
    const onGesture = () => {
      const element = scroller;
      if (!element || !flow || !ownsFlow(element)) return;
      gestureAt = performance.now();
      stopMotion();
      if (paging !== null) {
        paging.abort();
        paging = null;
        syncButtons(element, rowsOf(flow));
        keepVisible();
      }
    };
    const onWheel = (event) => {
      if (event.isTrusted && event.deltaY && !event.ctrlKey) onGesture();
    };
    const onTouchStart = (event) => {
      touchStart = event.isTrusted && event.touches.length === 1 ? event.touches[0] : void 0;
    };
    const onTouchMove = (event) => {
      const touch = event.touches.length === 1 ? event.touches[0] : void 0;
      if (touchStart && touch && event.isTrusted && Math.abs(touch.clientY - touchStart.clientY) > Math.abs(touch.clientX - touchStart.clientX)) onGesture();
    };
    const onScrollEnd = () => {
      manualScroll = false;
      gestureAt = -Infinity;
      cueTail();
    };
    const onScroll = () => {
      const element = scroller;
      if (!element || !flow || !ownsFlow(element)) return;
      const now = performance.now();
      if (selection && Math.abs(element.scrollTop - selection.top) <= 1) {
        selection = null;
        syncButtons(element, rowsOf(flow));
      }
      if (!manualScroll && now - gestureAt >= GESTURE_START_MS || !cluster?.hasAttribute("data-mobile-nav-available")) return;
      manualScroll = true;
      if (cluster.inert || now - lastRefreshAt >= REFRESH_MS) {
        const rows = rowsOf(flow);
        if (rows.length === 0) return;
        lastRefreshAt = now;
        syncButtons(element, rows);
        setShown(true);
      }
      keepVisible();
    };
    const detach = () => {
      window.clearTimeout(hideTimer);
      hideTimer = 0;
      gestureAt = lastRefreshAt = -Infinity;
      manualScroll = false;
      touchStart = void 0;
      paging?.abort();
      paging = null;
      view.abort();
      stopMotion();
      resize.disconnect();
      seat = header = null;
      cluster?.remove();
      scroller = cluster = flow = null;
      owner = void 0;
      buttons = [];
    };
    const observeLayout = (element, chat) => {
      resize.disconnect();
      resize.observe(element);
      resize.observe(chat);
      if (seat) resize.observe(seat);
      if (header) resize.observe(header);
      measure();
    };
    const mount = () => {
      const element = document.querySelector(SCROLLER);
      const host = element?.closest("[data-conversation-content]") ?? null;
      const id = host?.dataset.conversationSession;
      const nextFlow = element?.querySelector(CHAT_FLOW) ?? null;
      const nextSeat = element?.querySelector(SEAT) ?? null;
      const nextHeader = document.querySelector(HEADER);
      if (element && nextFlow && element === scroller && nextFlow === flow && id === owner && cluster?.parentElement === host) {
        if (seat !== nextSeat || header !== nextHeader) {
          seat = nextSeat;
          header = nextHeader;
          observeLayout(element, nextFlow);
        }
        return;
      }
      detach();
      if (!element || !host || !nextFlow || !id) return;
      view = new AbortController();
      scroller = element;
      flow = nextFlow;
      seat = nextSeat;
      header = nextHeader;
      owner = id;
      cluster = document.createElement("div");
      cluster.dataset.mobileNav = "chat-jump";
      cluster.setAttribute("role", "group");
      cluster.setAttribute("aria-label", t("chatJumpLabel"));
      setShown(false);
      const labels = { top: t("chatJumpTop"), prev: t("chatJumpPrev"), next: t("chatJumpNext"), bottom: t("chatJumpBottom") };
      for (const direction of Object.keys(ICONS2)) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.mobileNav = `chat-jump-${direction}`;
        button.setAttribute("aria-label", labels[direction]);
        button.innerHTML = `<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="${ICONS2[direction]}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        button.addEventListener("click", () => {
          if (cluster !== null && button.parentElement === cluster && !cluster.inert) void jump(direction);
        });
        cluster.appendChild(button);
        buttons.push(button);
      }
      host.appendChild(cluster);
      observeLayout(element, nextFlow);
      const listening = { passive: true, signal: view.signal };
      element.addEventListener("scroll", onScroll, listening);
      element.addEventListener("scrollend", onScrollEnd, listening);
      element.addEventListener("touchstart", onTouchStart, listening);
      element.addEventListener("touchmove", onTouchMove, listening);
      element.addEventListener("wheel", onWheel, listening);
    };
    const removeTask = addReconcilerTask({ name: "chat-jump", scopes: ["*"], ensure: mount, dispose: detach });
    window.addEventListener("resize", scheduleMeasure);
    viewport?.addEventListener("resize", scheduleMeasure);
    viewport?.addEventListener("scroll", scheduleMeasure);
    const onMotionChange = () => {
      if (reduced()) stopMotion();
    };
    motionQuery?.addEventListener("change", onMotionChange);
    document.addEventListener(VISIBLE_BAND_EVENT, scheduleMeasure);
    return () => {
      removeTask();
      motionQuery?.removeEventListener("change", onMotionChange);
      window.removeEventListener("resize", scheduleMeasure);
      viewport?.removeEventListener("resize", scheduleMeasure);
      viewport?.removeEventListener("scroll", scheduleMeasure);
      document.removeEventListener(VISIBLE_BAND_EVENT, scheduleMeasure);
      if (measureTimer !== 0) {
        window.clearTimeout(measureTimer);
        measureTimer = 0;
      }
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/composer-plus-toggle.ts
var CARD_SELECTOR = "[data-composer-card]";
var MENU_SELECTOR = "[data-trigger-menu]";
var EDITOR_SELECTOR = "[data-composer-input]";
function plusCard(event) {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const button = target.closest("button");
  if (button === null || !(button.classList.contains("uV2eYG_add") || button.getAttribute("aria-haspopup") === "listbox" && Array.from(button.classList).some((name) => name.endsWith("_add")))) return null;
  const card = button.closest(CARD_SELECTOR);
  return card instanceof HTMLElement ? card : null;
}
function openMenu(card) {
  for (const el of card.querySelectorAll(MENU_SELECTOR)) {
    if (el.closest(CARD_SELECTOR) !== card || el.closest("[hidden], [inert]")) continue;
    const box = el.getBoundingClientRect();
    if (box.width > 0 && box.height > 0 && el.getClientRects().length > 0 && window.getComputedStyle(el).visibility === "visible") return el;
  }
  return null;
}
function editorEl(card) {
  for (const el of card.querySelectorAll(EDITOR_SELECTOR)) {
    if (el instanceof HTMLElement && el.closest(CARD_SELECTOR) === card) return el;
  }
  return null;
}
var dropEditorFocus = (card) => {
  const editor = editorEl(card);
  if (editor !== null && document.activeElement === editor) editor.blur();
};
var escapeEditor = (card) => {
  const editor = editorEl(card);
  if (editor === null) return;
  editor.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true
    })
  );
};
function installComposerPlusToggle(ctx) {
  ctx.effect(() => {
    const openBefore = /* @__PURE__ */ new WeakMap();
    const onClickCapture = (event) => {
      const card = plusCard(event);
      if (card !== null && openMenu(card) !== null) openBefore.set(event, card);
    };
    const onClickBubble = (event) => {
      const card = openBefore.get(event);
      openBefore.delete(event);
      if (card && card.isConnected && plusCard(event) === card && openMenu(card) !== null) escapeEditor(card);
    };
    document.addEventListener("click", onClickCapture, true);
    document.addEventListener("click", onClickBubble, false);
    return () => {
      document.removeEventListener("click", onClickCapture, true);
      document.removeEventListener("click", onClickBubble, false);
    };
  }, "dsh-web-mobile: composer plus toggle");
  installMobileEffect(ctx, "dsh-web-mobile: composer plus keyboard guard", () => {
    let collapseTimers = [];
    const cancelCollapse = () => {
      for (const id of collapseTimers) window.clearTimeout(id);
      collapseTimers = [];
    };
    const onPointerDown = (event) => {
      const target = event.target;
      if (target instanceof Element && target.closest(EDITOR_SELECTOR)) cancelCollapse();
      const card = plusCard(event);
      if (card !== null) dropEditorFocus(card);
    };
    const onClickBubble = (event) => {
      const card = plusCard(event);
      if (card === null) return;
      cancelCollapse();
      for (const delay of [120, 320, 640]) {
        collapseTimers.push(
          window.setTimeout(() => {
            if (card.isConnected && openMenu(card) !== null) dropEditorFocus(card);
          }, delay)
        );
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClickBubble, false);
    return () => {
      cancelCollapse();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClickBubble, false);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/model-menu-anchor.ts
var MODEL_TRIGGER = '[class*="_7KE1Ra_trigger"]';
var MODEL_MENU = '[class*="_7KE1Ra_menu"]';
var COMPOSER_CARD = "[data-composer-card]";
var GUTTER = 8;
var SETTLE_MS = [0, 60, 200];
function installModelMenuAnchor(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: model menu anchor", () => {
    let raf = 0;
    let pending = null;
    let frameRects = null;
    const timers = [];
    let active = null;
    let activeTrigger = null;
    let activeCard = null;
    let placedLeft = null;
    const releasePlacement = () => {
      const placed = placedLeft;
      placedLeft = null;
      if (placed !== null && placed.el.style.left === placed.value) placed.el.style.left = placed.original;
    };
    const laidOut = (el) => {
      if (el === null) return null;
      const cached = frameRects?.get(el);
      if (cached !== void 0) return cached;
      const box = el.getBoundingClientRect();
      const result = box.width > 0 && box.height > 0 ? box : null;
      frameRects?.set(el, result);
      return result;
    };
    const findMenu = () => {
      for (const el of document.querySelectorAll(MODEL_MENU)) {
        if (laidOut(el) !== null) return el;
      }
      return null;
    };
    const place = (menu) => {
      const menuBox = laidOut(menu);
      if (menuBox === null) return;
      const width = menuBox.width;
      const viewport = document.documentElement.clientWidth;
      const max = Math.max(GUTTER, viewport - width - GUTTER);
      const triggerBox = laidOut(activeTrigger);
      const cardBox = laidOut(activeCard);
      const flush = triggerBox === null ? null : triggerBox.right - width;
      let left;
      if (flush !== null && flush >= GUTTER && flush <= max) left = flush;
      else if (cardBox !== null) left = cardBox.left + (cardBox.width - width) / 2;
      else return;
      const next = `${Math.round(Math.min(Math.max(left, GUTTER), max))}px`;
      if (placedLeft !== null && placedLeft.el !== menu) releasePlacement();
      if (placedLeft === null) {
        placedLeft = { el: menu, value: next, original: menu.style.left };
      } else {
        placedLeft.value = next;
      }
      if (menu.style.left !== next) menu.style.left = next;
    };
    const refresh = () => {
      active = findMenu();
      activeTrigger = active === null ? null : document.querySelector(MODEL_TRIGGER);
      activeCard = active === null ? null : document.querySelector(COMPOSER_CARD);
      if (active !== null) place(active);
    };
    const follow = () => {
      if (active === null) return;
      if (laidOut(active) === null) {
        releasePlacement();
        active = null;
        activeTrigger = null;
        activeCard = null;
        return;
      }
      place(active);
    };
    const schedule = (run) => {
      pending = run;
      if (raf !== 0) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const job = pending;
        pending = null;
        frameRects = /* @__PURE__ */ new Map();
        try {
          if (job !== null) job();
        } finally {
          frameRects = null;
        }
      });
    };
    const scheduleRefresh = () => {
      schedule(refresh);
      for (const delay of SETTLE_MS) timers.push(window.setTimeout(() => schedule(refresh), delay));
      while (timers.length > SETTLE_MS.length * 2) {
        const stale = timers.shift();
        if (stale !== void 0) window.clearTimeout(stale);
      }
    };
    const touchesMenu = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return false;
      return target.closest(MODEL_TRIGGER) !== null || target.closest(MODEL_MENU) !== null;
    };
    const onPointerDown = (event) => {
      if (touchesMenu(event)) scheduleRefresh();
    };
    const onKeyDown = (event) => {
      if (touchesMenu(event)) scheduleRefresh();
    };
    const onFocusIn = (event) => {
      if (touchesMenu(event)) scheduleRefresh();
    };
    const onClick = (event) => {
      if (touchesMenu(event)) scheduleRefresh();
    };
    const onViewportChange = () => {
      schedule(follow);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("click", onClick, true);
    window.addEventListener("resize", onViewportChange);
    document.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("resize", onViewportChange);
      document.removeEventListener("scroll", onViewportChange, true);
      if (raf !== 0) window.cancelAnimationFrame(raf);
      pending = null;
      frameRects = null;
      for (const timer of timers) window.clearTimeout(timer);
      timers.length = 0;
      releasePlacement();
      active = null;
      activeTrigger = null;
      activeCard = null;
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/prototype-focus-shadow.ts
var rules = /* @__PURE__ */ new Set();
var restore = null;
function shadowFocus(shouldSkip) {
  if (restore === null) {
    const proto = HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, "focus");
    const previous = proto.focus;
    if (typeof previous !== "function" || descriptor?.configurable === false || !descriptor && !Object.isExtensible(proto)) return () => {
    };
    const wrapper = function focus(options) {
      for (const rule2 of rules) if (rule2.shouldSkip(this)) return;
      previous.call(this, options);
    };
    try {
      Object.defineProperty(proto, "focus", {
        configurable: true,
        writable: true,
        enumerable: descriptor?.enumerable ?? false,
        value: wrapper
      });
    } catch {
      return () => {
      };
    }
    restore = () => {
      if (Object.getOwnPropertyDescriptor(proto, "focus")?.value !== wrapper) return;
      try {
        if (descriptor) Object.defineProperty(proto, "focus", descriptor);
        else delete proto.focus;
      } catch {
      }
    };
  }
  const rule = { shouldSkip };
  rules.add(rule);
  return () => {
    if (!rules.delete(rule)) return;
    if (rules.size === 0) {
      const release = restore;
      restore = null;
      release?.();
    }
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/shortcut-modal-keyboard-guard.ts
var AUTOFOCUS_FIELD = '[data-shortcut-modal="shortcuts"] [data-modal-autofocus]';
function installShortcutModalKeyboardGuard(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: shortcut modal keyboard guard", () => {
    const initialized = new WeakSet(document.querySelectorAll(AUTOFOCUS_FIELD));
    const pending = /* @__PURE__ */ new WeakSet();
    const release = shadowFocus((element) => {
      if (element.matches(AUTOFOCUS_FIELD)) {
        if (!initialized.has(element) && element.hasAttribute("data-dsh-automatic-focus")) {
          if (!pending.has(element)) {
            pending.add(element);
            Promise.resolve().then(() => initialized.add(element));
            const dialog = element.closest('[role="dialog"][aria-modal="true"]');
            if (dialog !== null && !dialog.contains(document.activeElement)) {
              dialog.focus({ preventScroll: true });
            }
          }
          return true;
        }
        initialized.add(element);
      }
      return false;
    });
    return () => release();
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/model-menu-keyboard-guard.ts
var HOST_MENU = '[data-menu-material], [class*="_7KE1Ra_menu"]';
var MODEL_SEARCHBOX = '[data-menu-material] input[role="searchbox"], input[role="searchbox"][aria-controls$="-models"]';
var IDLE_DISARM_MS = 2e3;
function installModelMenuKeyboardGuard(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: model menu keyboard guard", () => {
    let release = null;
    let idleTimer = 0;
    const arm = () => {
      if (release !== null) return;
      release = shadowFocus((element) => element.matches(MODEL_SEARCHBOX));
    };
    const disarm = () => {
      release?.();
      release = null;
    };
    const onPointerDown = () => {
      arm();
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (document.querySelector(HOST_MENU) === null) disarm();
      }, IDLE_DISARM_MS);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.clearTimeout(idleTimer);
      disarm();
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/composer-paste-guard.ts
var COMPOSER_INPUT_SELECTOR2 = "[data-composer-input]";
function shouldRerouteInsertText(event) {
  if (!event.isTrusted || event.defaultPrevented) return false;
  if (event.inputType !== "insertText") return false;
  const text = event.data;
  if (typeof text !== "string") return false;
  if (text === "\n" || text === "\r") return false;
  return text.includes("\n") || text.includes("\r");
}
function createPasteEvent(text) {
  if (typeof DataTransfer !== "function" || typeof ClipboardEvent !== "function") return null;
  try {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
    if (event.clipboardData?.getData("text/plain") !== text) return null;
    return event;
  } catch {
    return null;
  }
}
function installComposerPasteGuard(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: composer paste guard", () => {
    const onBeforeInput = (event) => {
      if (!(event instanceof InputEvent)) return;
      if (!shouldRerouteInsertText(event)) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const editor = target.closest(COMPOSER_INPUT_SELECTOR2);
      if (editor === null) return;
      const paste = createPasteEvent(event.data ?? "");
      if (paste === null) return;
      event.preventDefault();
      event.stopPropagation();
      editor.dispatchEvent(paste);
    };
    document.addEventListener("beforeinput", onBeforeInput, true);
    return () => {
      document.removeEventListener("beforeinput", onBeforeInput, true);
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/composer-enter-newline.ts
var COMPOSER_INPUT_SELECTOR3 = "[data-composer-input]";
var TRIGGER_MENU_SELECTOR = "[data-trigger-menu]";
var FRONT_OF_CRITICAL = 4 | 8;
function shouldEnterInsertNewline(event, menuOpen) {
  if (menuOpen) return false;
  if (event === null) return true;
  if (event.isComposing) return false;
  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
  return true;
}
function findCommand(editor, type) {
  const commands = editor._commands;
  if (!(commands instanceof Map)) return null;
  for (const command of commands.keys()) {
    if (command !== null && typeof command === "object" && command.type === type) return command;
  }
  return null;
}
function editorOf(root) {
  const editor = root.__lexicalEditor;
  if (editor === null || typeof editor !== "object") return null;
  const face = editor;
  return typeof face.registerCommand === "function" && typeof face.dispatchCommand === "function" ? editor : null;
}
function triggerMenuOpen() {
  for (const menu of document.querySelectorAll(TRIGGER_MENU_SELECTOR)) {
    const box = menu.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return true;
  }
  return false;
}
function installComposerEnterNewline(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: composer enter inserts newline", () => {
    const hooked = /* @__PURE__ */ new WeakMap();
    const disposers = /* @__PURE__ */ new Set();
    const hook = (root) => {
      const editor = editorOf(root);
      if (editor === null || hooked.has(editor)) return;
      const enter = findCommand(editor, "KEY_ENTER_COMMAND");
      const lineBreak = findCommand(editor, "INSERT_LINE_BREAK_COMMAND");
      if (enter === null || lineBreak === null) return;
      const unregister = editor.registerCommand(enter, (payload) => {
        const event = payload instanceof KeyboardEvent ? payload : null;
        if (payload !== null && event === null) return false;
        if (!shouldEnterInsertNewline(event, triggerMenuOpen())) return false;
        event?.preventDefault();
        editor.dispatchCommand(lineBreak, false);
        return true;
      }, FRONT_OF_CRITICAL);
      const dispose = () => {
        unregister();
        disposers.delete(dispose);
        hooked.delete(editor);
      };
      hooked.set(editor, dispose);
      disposers.add(dispose);
    };
    const ensure = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const root = target.closest(COMPOSER_INPUT_SELECTOR3);
      if (root !== null) hook(root);
    };
    document.addEventListener("focusin", ensure, true);
    document.addEventListener("keydown", ensure, true);
    document.addEventListener("beforeinput", ensure, true);
    const active = document.activeElement?.closest(COMPOSER_INPUT_SELECTOR3);
    if (active instanceof Element) hook(active);
    return () => {
      document.removeEventListener("focusin", ensure, true);
      document.removeEventListener("keydown", ensure, true);
      document.removeEventListener("beforeinput", ensure, true);
      for (const dispose of [...disposers]) dispose();
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/focus-gesture-guard.ts
var COMPOSER_CARD_SELECTOR2 = "[data-composer-card]";
var GESTURE_WINDOW_MS = 1200;
var TEXT_INPUT_TYPES = /* @__PURE__ */ new Set([
  "",
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
  "date",
  "time",
  "datetime-local",
  "month",
  "week"
]);
function isTextEntry(element) {
  if (element === null) return false;
  const tag = element.tagName;
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = element.type ?? "";
    return TEXT_INPUT_TYPES.has(type.toLowerCase());
  }
  const editable = element.getAttribute("contenteditable");
  return editable !== null && editable !== "false";
}
function shouldBlockProgrammaticFocus(element, gestureTarget, sinceGestureMs) {
  if (!isTextEntry(element)) return false;
  if (gestureTarget === null) return true;
  if (sinceGestureMs > GESTURE_WINDOW_MS) return true;
  return !(element === gestureTarget || element.contains(gestureTarget) || gestureTarget.contains(element));
}
function installFocusGestureGuard(ctx) {
  installMobileEffect(ctx, "dsh-web-mobile: focus requires a real tap", () => {
    let gestureTarget = null;
    let gestureAt = 0;
    const blurUnfocusedTap = (target) => {
      const active = document.activeElement;
      if (!(active instanceof Element) || !isTextEntry(active)) return;
      if (active === target || active.contains(target) || target.contains(active)) return;
      if (target.closest(COMPOSER_CARD_SELECTOR2) !== null) return;
      if (typeof active.blur !== "function") return;
      active.blur();
    };
    const record = (event) => {
      const target = event.target;
      if (target instanceof Element) {
        gestureTarget = target;
        gestureAt = performance.now();
        blurUnfocusedTap(target);
      }
    };
    const isAllowed = (element) => !shouldBlockProgrammaticFocus(
      element,
      gestureTarget,
      gestureTarget === null ? Number.POSITIVE_INFINITY : performance.now() - gestureAt
    );
    const patch = (owner) => {
      if (owner === void 0) return () => {
      };
      const original = owner.focus;
      if (typeof original !== "function") return () => {
      };
      const wrapper = function focus(options) {
        if (isAllowed(this)) original.call(this, options);
      };
      try {
        Object.defineProperty(owner, "focus", {
          configurable: true,
          writable: true,
          enumerable: Object.getOwnPropertyDescriptor(owner, "focus")?.enumerable ?? false,
          value: wrapper
        });
      } catch {
        return () => {
        };
      }
      return () => {
        if (Object.getOwnPropertyDescriptor(owner, "focus")?.value !== wrapper) return;
        try {
          Object.defineProperty(owner, "focus", { configurable: true, writable: true, value: original });
        } catch {
        }
      };
    };
    const disposers = [];
    disposers.push(patch(globalThis.HTMLElement?.prototype));
    if (typeof HTMLInputElement !== "undefined") disposers.push(patch(HTMLInputElement.prototype));
    if (typeof HTMLTextAreaElement !== "undefined") disposers.push(patch(HTMLTextAreaElement.prototype));
    const onFocusIn = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (isAllowed(target)) return;
      if (typeof target.blur) target.blur();
    };
    document.addEventListener("pointerdown", record, true);
    document.addEventListener("touchstart", record, { capture: true, passive: true });
    document.addEventListener("mousedown", record, true);
    document.addEventListener("focusin", onFocusIn, true);
    return () => {
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("pointerdown", record, true);
      document.removeEventListener("touchstart", record, { capture: true });
      document.removeEventListener("mousedown", record, true);
      for (const dispose of disposers) dispose();
    };
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/attachment-mention-core.ts
var ATTACHMENT_SOURCE = "mobile-nav-attachments";
var ATTACHMENT_SOURCE_ORDER = -10;
var REF_VERSION = 1;
function isRecord(value) {
  return typeof value === "object" && value !== null;
}
function draftAttachmentIdsOf(state2) {
  if (!isRecord(state2)) return [];
  const ids = Array.isArray(state2.attachmentIds) ? state2.attachmentIds : [];
  return ids.filter((id) => typeof id === "string");
}
function normalizeDraftAttachments(descriptors, uploads) {
  if (!Array.isArray(descriptors)) return [];
  const out = [];
  for (const raw of descriptors) {
    if (!isRecord(raw) || typeof raw.id !== "string") continue;
    const kind = raw.kind === "image" || raw.kind === "file" ? raw.kind : void 0;
    if (kind === void 0) continue;
    const file = isRecord(raw.file) ? raw.file : void 0;
    const name = typeof file?.name === "string" ? file.name : "";
    const size = typeof file?.size === "number" && Number.isFinite(file.size) ? file.size : void 0;
    const upload = isRecord(uploads) && isRecord(uploads[raw.id]) ? uploads[raw.id] : void 0;
    const status = upload?.status === "uploading" || upload?.status === "ready" || upload?.status === "error" ? upload.status : void 0;
    out.push({
      id: raw.id,
      kind,
      name,
      ...size === void 0 ? {} : { bytes: size },
      ...kind === "file" && status !== void 0 ? { status } : {}
    });
  }
  return out;
}
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}
function buildRefs(attachments) {
  const counts = /* @__PURE__ */ new Map();
  for (const a of attachments) counts.set(a.name, (counts.get(a.name) ?? 0) + 1);
  return attachments.map((a, index) => ({
    v: REF_VERSION,
    id: a.id,
    kind: a.kind,
    name: a.name,
    ordinal: index + 1,
    ambiguous: a.name === "" || (counts.get(a.name) ?? 0) > 1
  }));
}
function labelOf(ref, copy) {
  return ref.name === "" ? copy.unnamed(ref.ordinal) : ref.name;
}
function matchesQuery(name, query, drilled) {
  if (drilled || query.includes("/")) return false;
  const q = query.trim().toLowerCase();
  return q === "" || name.toLowerCase().includes(q);
}
function buildCandidates(attachments, query, drilled, copy) {
  const q = query.trim().toLowerCase();
  const rows = [];
  for (const [index, ref] of buildRefs(attachments).entries()) {
    const attachment = attachments[index];
    if (attachment === void 0) continue;
    const label = labelOf(ref, copy);
    if (!matchesQuery(label, query, drilled)) continue;
    const parts = [attachment.kind === "image" ? copy.kindImage : copy.kindFile];
    if (attachment.bytes !== void 0) parts.push(formatBytes(attachment.bytes));
    if (attachment.status === "uploading") parts.push(copy.uploading);
    else if (attachment.status === "error") parts.push(copy.failed);
    rows.push({
      rank: q !== "" && label.toLowerCase().startsWith(q) ? 0 : 1,
      index,
      row: { name: label, description: parts.join(" · "), icon: "file", section: copy.section, value: JSON.stringify(ref) }
    });
  }
  rows.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return rows.map((entry) => entry.row);
}
function parseRef(value) {
  if (typeof value !== "string") return void 0;
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    return void 0;
  }
  if (!isRecord(parsed) || parsed.v !== REF_VERSION) return void 0;
  const { id, kind, name, ordinal, ambiguous } = parsed;
  if (typeof id !== "string" || kind !== "file" && kind !== "image" || typeof name !== "string") return void 0;
  if (typeof ordinal !== "number" || !Number.isInteger(ordinal) || ordinal < 1 || typeof ambiguous !== "boolean") return void 0;
  return { v: REF_VERSION, id, kind, name, ordinal, ambiguous };
}
function clipboardTextOf(ref, copy) {
  return `@${copy.mention}:${ref.name === "" ? `#${ref.ordinal}` : ref.name}`;
}
function insertForPick(value, copy) {
  const ref = parseRef(value);
  if (ref === void 0) return void 0;
  return {
    source: ATTACHMENT_SOURCE,
    ref: JSON.stringify(ref),
    label: labelOf(ref, copy),
    appearance: "file",
    clipboardText: clipboardTextOf(ref, copy)
  };
}
function serializeRef(ref) {
  const parsed = parseRef(ref);
  if (parsed === void 0) throw new Error(`${ATTACHMENT_SOURCE}: unrecognized attachment reference`);
  const kind = parsed.kind === "image" ? "Image" : "File";
  const named = parsed.name === "" ? kind : `${kind} ${JSON.stringify(parsed.name)}`;
  return parsed.ambiguous ? `[attachment #${parsed.ordinal}: ${named}]` : `[attachment: ${named}]`;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/attachment-mention.ts
var ATTACHMENT_NS = "dshWebMobileNav.attachments";
var ATTACHMENT_ZH = {
  "section": "本次附件",
  "kind.file": "文件",
  "kind.image": "图片",
  "status.uploading": "上传中",
  "status.failed": "上传失败",
  "unnamed": "附件 {n}",
  "mention": "附件"
};
var ATTACHMENT_EN = {
  "section": "Attachments in this message",
  "kind.file": "File",
  "kind.image": "Image",
  "status.uploading": "Uploading",
  "status.failed": "Upload failed",
  "unnamed": "Attachment {n}",
  "mention": "attachment"
};
function readDraftAttachments(ctx, sessionId) {
  const sessions = ctx.get("sessions");
  const conversation = ctx.get("conversation");
  const actx = sessions?.scope?.(sessionId);
  if (actx === void 0 || conversation?.input?.for === void 0) return [];
  const ids = draftAttachmentIdsOf(conversation.input.for(actx)?.state?.getSnapshot());
  if (ids.length === 0) return [];
  const descriptors = typeof conversation.resolveDraftAttachments === "function" ? conversation.resolveDraftAttachments(ids) : void 0;
  return normalizeDraftAttachments(descriptors, conversation.fileUploads?.getSnapshot());
}
function copyOf(ctx) {
  const t = ctx.locale.bind(ATTACHMENT_NS);
  return {
    section: t("section"),
    kindFile: t("kind.file"),
    kindImage: t("kind.image"),
    uploading: t("status.uploading"),
    failed: t("status.failed"),
    unnamed: (n) => t("unnamed", { n }),
    mention: t("mention")
  };
}
function createAttachmentSource(ctx) {
  return {
    trigger: "@",
    name: ATTACHMENT_SOURCE,
    order: ATTACHMENT_SOURCE_ORDER,
    // Section title comes from the candidates' own `section`; the group title
    // would otherwise look up `slash.menu` with our raw source name.
    showGroupTitle: false,
    candidates(session, req) {
      if (req.signal.aborted) return Promise.resolve([]);
      try {
        return Promise.resolve(buildCandidates(readDraftAttachments(ctx, session.sessionId), req.query, req.drilled === true, copyOf(ctx)));
      } catch {
        return Promise.resolve([]);
      }
    },
    onPick({ candidate }) {
      const insert = insertForPick(candidate.value, copyOf(ctx));
      return insert === void 0 ? void 0 : { insert };
    },
    codec: {
      // The chip's own clipboard projection is cached on the occurrence at
      // insert time; this path only serves owner-side re-projection.
      clipboardText: (ref) => insertForPick(ref, copyOf(ctx))?.clipboardText ?? "",
      serialize: (ref) => {
        try {
          return Promise.resolve(serializeRef(ref));
        } catch (error) {
          return Promise.reject(error);
        }
      }
    }
  };
}
function installAttachmentMention(ctx) {
  ctx.effect(() => ctx.locale.register(ATTACHMENT_NS, { zh: ATTACHMENT_ZH, en: ATTACHMENT_EN }), "dsh-web-mobile: attachment mention dictionaries");
  ctx.inject(["inputTriggers"], (scope) => {
    installMobileEffect(scope, "dsh-web-mobile: attachment mention source", () => {
      const registry = scope.get("inputTriggers");
      if (typeof registry?.registerSource !== "function") return void 0;
      return registry.registerSource(createAttachmentSource(scope));
    });
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/components/file-share-locale.ts
var FILE_SHARE_NS = "dshWebMobileNavFileShare";
var fileShareZh = {
  "shareFile": "分享「{name}」",
  "downloadFile": "下载「{name}」",
  "sharing": "正在准备文件…",
  "downloadedUnsupported": "当前环境不支持直接分享；已开始下载，请在系统保存位置确认",
  "downloadedTooLarge": "文件超过 50 MB；已开始下载，请在系统保存位置确认",
  "downloadedShareFailed": "分享未能完成；已开始下载，请在系统保存位置确认",
  "errorTooLarge": "文件太大（超过 200 MB），无法在手机端分享或下载",
  "errorNotFound": "文件不存在或已被移动",
  "errorGeneric": "分享失败：{message}"
};
var fileShareEn = {
  "shareFile": 'Share "{name}"',
  "downloadFile": 'Download "{name}"',
  "sharing": "Preparing file…",
  "downloadedUnsupported": "Direct sharing is unavailable here; a download has started — confirm it at the location your system shows",
  "downloadedTooLarge": "The file is over 50 MB; a download has started — confirm it at the location your system shows",
  "downloadedShareFailed": "Sharing did not finish; a download has started — confirm it at the location your system shows",
  "errorTooLarge": "The file is too large (over 200 MB) to share or download on mobile",
  "errorNotFound": "The file no longer exists or was moved",
  "errorGeneric": "Share failed: {message}"
};

// tavern-plugin/packages/dsh-web-mobile/src/client/components/file-share-controls.tsx
var import_react = require("react");
var primitives2 = __toESM(require("@deepseek-ai/dsh-client-ui-primitives"), 1);

// tavern-plugin/packages/dsh-web-mobile/src/client/components/file-share-core.ts
var SHARE_MAX_BYTES = 50 * 1024 * 1024;
var READ_MAX_BYTES = 200 * 1024 * 1024;
var CHUNK_BYTES = 1024 * 1024;
var FileShareError = class extends Error {
  code;
  /**
   * @param code - stable failure code.
   * @param message - diagnostic text.
   */
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "FileShareError";
  }
};
function remoteFailure(error) {
  const code = error.code ?? "";
  if (code === "workspace-file/too-large") return new FileShareError("too-large", error.message ?? code);
  if (code === "workspace-file/not-found" || code === "workspace-file/not-regular-file") {
    return new FileShareError("not-found", error.message ?? code);
  }
  return new FileShareError("read-failed", error.message ?? (code || "read failed"));
}
async function readWholeFile(read, path, signal, chunk = CHUNK_BYTES, max = READ_MAX_BYTES) {
  const parts = [];
  let offset = 0;
  for (; ; ) {
    signal.throwIfAborted();
    const result = await read(path, { offset, length: chunk }, signal);
    signal.throwIfAborted();
    if (!result.ok) throw remoteFailure(result.error);
    const { data, eof, bytes } = result.value;
    if (bytes !== void 0 && bytes > max) {
      throw new FileShareError("too-large", `${path}: ${bytes} bytes exceed the ${max} byte share cap`);
    }
    parts.push(new Uint8Array(data));
    offset += data.length;
    if (offset > max) throw new FileShareError("too-large", `${path}: more than ${max} bytes`);
    if (eof || data.length === 0) break;
  }
  return { parts, size: offset };
}
function isAbortError(error) {
  return typeof error === "object" && error !== null && error.name === "AbortError";
}
function canShareFiles(deps) {
  return deps.share !== void 0 && deps.canShare !== void 0;
}
async function deliverFile(file, deps) {
  if (file.size > (deps.shareMax ?? SHARE_MAX_BYTES)) {
    deps.download(file);
    return { kind: "downloaded", reason: "too-large" };
  }
  const share = deps.share;
  if (share === void 0) {
    deps.download(file);
    return { kind: "downloaded", reason: "unsupported" };
  }
  let supported = false;
  try {
    supported = deps.canShare?.({ files: [file] }) === true;
  } catch {
    supported = false;
  }
  if (!supported) {
    deps.download(file);
    return { kind: "downloaded", reason: "unsupported" };
  }
  try {
    await share({ files: [file], title: file.name });
    return { kind: "shared" };
  } catch (error) {
    if (isAbortError(error)) return { kind: "cancelled" };
    deps.download(file);
    return { kind: "downloaded", reason: "share-failed" };
  }
}
var MIME_BY_EXTENSION = {
  txt: "text/plain",
  log: "text/plain",
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  xml: "application/xml",
  yaml: "text/yaml",
  yml: "text/yaml",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  js: "text/javascript",
  mjs: "text/javascript",
  ts: "text/plain",
  tsx: "text/plain",
  py: "text/plain",
  sh: "text/plain",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  heic: "image/heic",
  avif: "image/avif",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  pdf: "application/pdf",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation"
};
function fileNameOf(path) {
  const segments = path.split(/[/\\]+/).filter(Boolean);
  return segments.at(-1) ?? path;
}
function mimeTypeOf(name) {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "application/octet-stream";
  return MIME_BY_EXTENSION[name.slice(dot + 1).toLowerCase()] ?? "application/octet-stream";
}

// tavern-plugin/packages/dsh-web-mobile/src/client/components/file-share-controls.tsx
var import_jsx_runtime2 = require("react/jsx-runtime");
var hostTable = primitives2;
var asIcon = (value) => typeof value === "function" ? value : void 0;
var hostShareIcon = asIcon(hostTable.IconShareOutlineRegular);
var hostWarningIcon = asIcon(hostTable.IconWarningOutlineRegular);
var HostToastComponent = typeof hostTable.Toast === "function" ? hostTable.Toast : void 0;
var SHARE_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M8 1.5v8.5M8 1.5 5 4.5M8 1.5l3 3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 7H4a1.5 1.5 0 0 0-1.5 1.5v4A1.5 1.5 0 0 0 4 14h8a1.5 1.5 0 0 0 1.5-1.5v-4A1.5 1.5 0 0 0 12 7h-1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
var DOWNLOAD_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path d="M8 1.5v8.5M8 10 5 7M8 10l3-3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12.5H4A1.5 1.5 0 0 0 2.5 14v.5h11V14A1.5 1.5 0 0 0 12 12.5h-1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
function DownloadGlyph() {
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { "aria-hidden": "true", dangerouslySetInnerHTML: { __html: DOWNLOAD_SVG } });
}
function ShareGlyph() {
  if (hostShareIcon !== void 0) {
    const Icon = hostShareIcon;
    return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Icon, { size: 16 });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { "aria-hidden": "true", dangerouslySetInnerHTML: { __html: SHARE_SVG } });
}
function showFallbackNotice(text) {
  document.querySelector('[data-mobile-nav="file-share-toast"]')?.remove();
  const node = document.createElement("div");
  node.dataset.mobileNav = "file-share-toast";
  node.setAttribute("role", "status");
  node.textContent = text;
  document.body.appendChild(node);
  setTimeout(() => node.remove(), 3e3);
}
function shareLabel(t, name) {
  return canShareFiles(platformDeps()) ? t("shareFile", { name }) : t("downloadFile", { name });
}
function outcomeText(outcome, t) {
  if (outcome.kind !== "downloaded") return null;
  if (outcome.reason === "too-large") return t("downloadedTooLarge");
  if (outcome.reason === "share-failed") return t("downloadedShareFailed");
  return t("downloadedUnsupported");
}
function failureText(error, t) {
  if (error instanceof FileShareError) {
    if (error.code === "too-large") return t("errorTooLarge");
    if (error.code === "not-found") return t("errorNotFound");
  }
  return t("errorGeneric", { message: error instanceof Error ? error.message : String(error) });
}
function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3e4);
}
function platformDeps() {
  const nav = navigator;
  const bridge = window.DSHA;
  return {
    canShare: typeof bridge?.canShareFile === "function" ? (data) => data.files.length === 1 && bridge.canShareFile(data.files[0]) : typeof nav.canShare === "function" ? (data) => nav.canShare(data) : void 0,
    share: typeof bridge?.shareFile === "function" ? (data) => bridge.shareFile(data.files[0]) : typeof nav.share === "function" ? (data) => nav.share(data) : void 0,
    download: downloadFile
  };
}
function useFileShare(sessionId, readFileRange, t, hostId) {
  const [busyPath, setBusyPath] = (0, import_react.useState)(null);
  const [notice, setNotice] = (0, import_react.useState)(null);
  const inFlight = (0, import_react.useRef)(null);
  const seq = (0, import_react.useRef)(0);
  const latest = (0, import_react.useRef)({ sessionId, hostId, readFileRange, t });
  latest.current = { sessionId, hostId, readFileRange, t };
  (0, import_react.useEffect)(() => () => inFlight.current?.abort(), []);
  const announce = (0, import_react.useCallback)((text) => {
    if (HostToastComponent === void 0) {
      showFallbackNotice(text);
      return;
    }
    seq.current += 1;
    setNotice({ seq: seq.current, text });
  }, []);
  const share = (0, import_react.useCallback)((path) => {
    if (inFlight.current !== null) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setBusyPath(path);
    const { sessionId: id, hostId: targetHostId, readFileRange: read, t: tr } = latest.current;
    const run = async () => {
      const { parts } = await readWholeFile(
        (p, range, signal) => read(id, p, range, signal, targetHostId),
        path,
        controller.signal
      );
      const name = fileNameOf(path);
      const file = new File(parts, name, { type: mimeTypeOf(name) });
      const outcome = await deliverFile(file, platformDeps());
      const text = outcomeText(outcome, tr);
      if (text !== null) announce(text);
    };
    run().catch((error) => {
      if (controller.signal.aborted) return;
      console.warn("[dsh-web-mobile] file share failed:", error);
      announce(failureText(error, tr));
    }).finally(() => {
      if (inFlight.current === controller) inFlight.current = null;
      if (!controller.signal.aborted) setBusyPath(null);
    });
  }, [announce]);
  const toast = notice === null || HostToastComponent === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
    HostToastComponent,
    {
      text: notice.text,
      ...hostWarningIcon === void 0 ? {} : { icon: /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(IconWarning, {}) },
      onDone: () => setNotice(null)
    },
    notice.seq
  );
  return { busyPath, share, toast };
}
function IconWarning() {
  const Icon = hostWarningIcon;
  return Icon === void 0 ? null : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(Icon, {});
}
function FilePreviewShareButton({ absolutePath, hostId, sessionId, readFileRange, t }) {
  const { busyPath, share, toast } = useFileShare(sessionId, readFileRange, t, hostId);
  const busy = busyPath !== null;
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
      "button",
      {
        type: "button",
        "data-mobile-nav": "file-share-preview",
        "aria-label": busy ? t("sharing") : shareLabel(t, fileNameOf(absolutePath)),
        "aria-busy": busy,
        disabled: busy,
        onClick: () => share(absolutePath),
        children: canShareFiles(platformDeps()) ? /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(ShareGlyph, {}) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(DownloadGlyph, {})
      }
    ),
    toast
  ] });
}
var ROW_BUTTON = "file-share-row";
function FilesRowShare({ hostId, sessionId, readFileRange, t }) {
  const { busyPath, share, toast } = useFileShare(sessionId, readFileRange, t, hostId);
  const anchorRef = (0, import_react.useRef)(null);
  const latest = (0, import_react.useRef)({ busyPath, share, t });
  latest.current = { busyPath, share, t };
  const decorateRef = (0, import_react.useRef)(null);
  (0, import_react.useEffect)(() => {
    const anchor = anchorRef.current;
    const scope = anchor?.closest('[data-files-state="tree"]') ?? anchor?.closest("[data-files-page]") ?? null;
    if (scope === null) return void 0;
    const findBody = () => scope.matches('[data-files-state="tree"]') ? scope.querySelector("[data-files-body]") : scope.querySelector('[data-files-state="tree"] [data-files-body]');
    const onClick = (event) => {
      event.preventDefault();
      event.stopPropagation();
      const button = event.currentTarget;
      const path = button.parentElement?.getAttribute("data-files-path");
      if (path) latest.current.share(path);
    };
    const decorate = () => {
      const body = findBody();
      if (body === null) return;
      const { busyPath: busy, t: tr } = latest.current;
      for (const stale of body.querySelectorAll(`[data-mobile-nav="${ROW_BUTTON}"]`)) {
        if (stale.parentElement?.getAttribute("data-files-entry") !== "file") {
          stale.removeEventListener("click", onClick);
          stale.remove();
        }
      }
      for (const row of body.querySelectorAll('li[data-files-entry="file"]')) {
        let button = row.querySelector(`:scope > [data-mobile-nav="${ROW_BUTTON}"]`);
        if (button === null) {
          button = document.createElement("button");
          button.type = "button";
          button.dataset.mobileNav = ROW_BUTTON;
          button.innerHTML = canShareFiles(platformDeps()) ? SHARE_SVG : DOWNLOAD_SVG;
          button.addEventListener("click", onClick);
          row.appendChild(button);
        }
        const path = row.getAttribute("data-files-path") ?? "";
        const active = busy !== null && busy === path;
        const label = active ? tr("sharing") : shareLabel(tr, fileNameOf(path));
        const blocked = busy !== null;
        if (button.getAttribute("aria-label") !== label) button.setAttribute("aria-label", label);
        if (button.disabled !== blocked) button.disabled = blocked;
        if (active) button.setAttribute("aria-busy", "true");
        else button.removeAttribute("aria-busy");
      }
    };
    decorateRef.current = decorate;
    let raf = 0;
    const schedule = () => {
      if (raf !== 0) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        decorate();
      });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(scope, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-files-state"]
    });
    decorate();
    return () => {
      observer.disconnect();
      if (raf !== 0) cancelAnimationFrame(raf);
      decorateRef.current = null;
      for (const button of scope.querySelectorAll(`[data-mobile-nav="${ROW_BUTTON}"]`)) {
        button.removeEventListener("click", onClick);
        button.remove();
      }
    };
  }, []);
  (0, import_react.useEffect)(() => {
    decorateRef.current?.();
  }, [busyPath, t]);
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("span", { hidden: true, "data-mobile-nav": "file-share-anchor", ref: anchorRef }),
    toast
  ] });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/file-share.ts
function installFileShare(ctx) {
  ctx.inject(["slots", "locale", "remote", "remote.workspaceFiles"], (scope) => {
    scope.effect(
      () => scope.locale.register(FILE_SHARE_NS, { zh: fileShareZh, en: fileShareEn }),
      "dsh-web-mobile: file-share dictionaries"
    );
    const useTarget = typeof ctx.sessions?.searchStream === "function";
    const { remote } = scope;
    const inject2 = () => ({
      readFileRange: (sessionId, path, range, signal, hostId) => {
        if (useTarget) {
          const target = hostId ? { path, hostId } : { path };
          return remote.workspaceFiles.readBytes(sessionId, target, { range }, signal);
        }
        if (hostId) {
          return Promise.resolve({
            ok: false,
            error: { code: "workspace-file/remote-unsupported" }
          });
        }
        return remote.workspaceFiles.readBytes(sessionId, path, { range }, signal);
      }
    });
    installMobileEffect(scope, "dsh-web-mobile: file share", () => {
      const stops = [
        scope.slots.inject("sidebar.right.tab.document.actions", () => scope.slots.register({
          name: "sidebar.right.tab.document.actions",
          id: "mobile-nav-file-share",
          order: 100,
          locale: FILE_SHARE_NS,
          inject: inject2
        }, FilePreviewShareButton)),
        scope.slots.inject("sidebar.right.tab.files.actions", () => scope.slots.register({
          name: "sidebar.right.tab.files.actions",
          id: "mobile-nav-file-share-rows",
          order: 100,
          locale: FILE_SHARE_NS,
          inject: inject2
        }, FilesRowShare))
      ];
      return () => {
        for (const stop of stops) stop();
      };
    });
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/sessions-compat.ts
function currentSessionIdOf(list) {
  if (typeof list !== "object" || list === null) return void 0;
  const snapshot = list;
  for (const key in snapshot.byId) {
    const summary = snapshot.byId[key];
    if (summary === void 0) continue;
    const mainView = summary.retainedBy?.mainView;
    if (typeof mainView === "number" && mainView > 0 && typeof summary.id === "string") return summary.id;
  }
  return void 0;
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/native-bridge.ts
function formatInsetPx(value) {
  const n = typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : 0;
  return n === 0 ? "0px" : `${n}px`;
}
function applyNativeSafeAreaInsets(insets) {
  if (!insets || typeof document === "undefined" || !document.documentElement) return;
  const el = document.documentElement;
  if (insets.edgeToEdge !== false) {
    el.dataset.dshNativeEdgeToEdge = "1";
  }
  const s = el.style;
  s.setProperty("--dsha-safe-area-inset-top", formatInsetPx(insets.top));
  s.setProperty("--dsha-safe-area-inset-right", formatInsetPx(insets.right));
  s.setProperty("--dsha-safe-area-inset-bottom", formatInsetPx(insets.bottom));
  s.setProperty("--dsha-safe-area-inset-left", formatInsetPx(insets.left));
}
function getNativeBridge() {
  return window.DshTavernNative;
}
function triggerNativeHaptic(kind) {
  try {
    getNativeBridge()?.haptic?.(kind);
  } catch {
  }
}
var DRAWER_THRESHOLD_DEDUPE_MS = 1e3;
function shouldFireDrawerThreshold(lastInteractionHapticAt, now) {
  return now - lastInteractionHapticAt >= DRAWER_THRESHOLD_DEDUPE_MS;
}
function computeHorizontalEdgeFade(scrollLeft, clientWidth, scrollWidth) {
  if (scrollWidth <= clientWidth + 2) return "";
  const leftHidden = scrollLeft > 2;
  const rightHidden = scrollLeft + clientWidth < scrollWidth - 2;
  if (leftHidden && rightHidden) return "both";
  if (leftHidden) return "left";
  if (rightHidden) return "right";
  return "";
}
function applyThermalDataset(throttled) {
  document.documentElement.dataset.dshThermal = throttled ? "light" : "normal";
}
var HORIZONTAL_STRIP_SELECTOR = [
  ".dsh-tavern-dock-actions",
  ".dsh-tavern-script-buttons",
  '[data-mobile-nav="edge-strip"]',
  '[role="tablist"]'
].join(",");
function updateStripFade(el) {
  const mode = computeHorizontalEdgeFade(el.scrollLeft, el.clientWidth, el.scrollWidth);
  if (mode === "") {
    if (el.hasAttribute("data-dsh-edge-fade")) el.removeAttribute("data-dsh-edge-fade");
  } else if (el.getAttribute("data-dsh-edge-fade") !== mode) {
    el.setAttribute("data-dsh-edge-fade", mode);
  }
}
function installNativeBridge(ctx) {
  ctx.effect(() => {
    const cleanups = [];
    const bridge = getNativeBridge();
    if (bridge !== void 0) {
      document.documentElement.dataset.dshNativeWebview = "1";
      cleanups.push(() => {
        delete document.documentElement.dataset.dshNativeWebview;
      });
      try {
        const raw = bridge.getCapabilities?.();
        if (raw) {
          const caps = JSON.parse(raw);
          if (typeof caps.motorTier === "string" && caps.motorTier !== "") {
            document.documentElement.dataset.dshMotor = caps.motorTier;
          }
          if (typeof caps.thermalThrottled === "boolean") {
            applyThermalDataset(caps.thermalThrottled);
          }
        }
      } catch {
      }
      try {
        const rawInsets = bridge.getSafeAreaInsets?.();
        if (rawInsets) {
          applyNativeSafeAreaInsets(JSON.parse(rawInsets));
        }
      } catch {
      }
      const onSafeArea = (event) => {
        const detail = event.detail;
        if (detail) applyNativeSafeAreaInsets(detail);
      };
      window.addEventListener("dsh-tavern:safe-area", onSafeArea);
      cleanups.push(() => window.removeEventListener("dsh-tavern:safe-area", onSafeArea));
      const onThermal = (event) => {
        const detail = event.detail;
        if (detail && typeof detail.throttled === "boolean") {
          applyThermalDataset(detail.throttled);
        }
      };
      window.addEventListener("dsh-tavern:thermal", onThermal);
      cleanups.push(() => window.removeEventListener("dsh-tavern:thermal", onThermal));
      let lastSessionId = "";
      const syncSession = () => {
        try {
          const listState = ctx.sessions?.list?.getSnapshot?.();
          const sid = currentSessionIdOf(listState) ?? "";
          if (sid !== lastSessionId) {
            lastSessionId = sid;
            bridge.setActiveSession?.(sid);
          }
        } catch {
        }
      };
      syncSession();
      const sessionsList = ctx.sessions?.list;
      if (typeof sessionsList?.subscribe === "function") {
        const unsub = sessionsList.subscribe(syncSession);
        if (typeof unsub === "function") cleanups.push(unsub);
      }
      const PRESSABLE_SELECTOR = 'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"], [role="option"], [role="tab"], [role="treeitem"], a[href], summary';
      let lastInteractionHapticAt = -Infinity;
      const fireInteractionHaptic = (kind) => {
        lastInteractionHapticAt = performance.now();
        triggerNativeHaptic(kind);
      };
      const SCROLLABLE_ANCESTOR_LIMIT = 12;
      const inScrollableAncestor = (target) => {
        let node = target;
        for (let depth = 0; depth < SCROLLABLE_ANCESTOR_LIMIT && node !== null; depth += 1) {
          const style = getComputedStyle(node);
          if (/auto|scroll|overlay/.test(style.overflowX + style.overflowY)) {
            if (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1) return true;
          }
          node = node.parentElement;
        }
        return false;
      };
      let pressHapticFired = false;
      let pressHapticAt = 0;
      let pendingPressTimer = 0;
      let pressOriginX = 0;
      let pressOriginY = 0;
      const PRESS_CLICK_WINDOW_MS = 1e3;
      const SCROLL_PRESS_DELAY_MS = 90;
      const SCROLL_PRESS_SLOP_PX = 8;
      const cancelPendingPress = () => {
        if (pendingPressTimer !== 0) {
          window.clearTimeout(pendingPressTimer);
          pendingPressTimer = 0;
        }
      };
      const onPointerDown = (event) => {
        cancelPendingPress();
        pressHapticFired = false;
        pressHapticAt = 0;
        if (event.pointerType === "mouse") return;
        const target = event.target instanceof Element ? event.target : null;
        if (target === null) return;
        if (target.closest('input[type="checkbox"], input[type="radio"], [role="switch"]')) return;
        const interactive = target.closest(PRESSABLE_SELECTOR);
        if (interactive === null) return;
        if (inScrollableAncestor(interactive)) {
          pressOriginX = event.clientX;
          pressOriginY = event.clientY;
          pendingPressTimer = window.setTimeout(() => {
            pendingPressTimer = 0;
            pressHapticFired = true;
            pressHapticAt = performance.now();
            fireInteractionHaptic("press");
          }, SCROLL_PRESS_DELAY_MS);
          return;
        }
        pressHapticFired = true;
        pressHapticAt = performance.now();
        fireInteractionHaptic("press");
      };
      const onPointerMove = (event) => {
        if (pendingPressTimer === 0) return;
        if (Math.hypot(event.clientX - pressOriginX, event.clientY - pressOriginY) > SCROLL_PRESS_SLOP_PX) {
          cancelPendingPress();
        }
      };
      const onPointerUp = () => {
        cancelPendingPress();
      };
      const onClick = (event) => {
        cancelPendingPress();
        if (!event.isTrusted) return;
        const target = event.target instanceof Element ? event.target : null;
        if (target === null) return;
        if (target.closest('input[type="checkbox"], input[type="radio"], [role="switch"]')) return;
        const interactive = target.closest(PRESSABLE_SELECTOR);
        if (interactive !== null) {
          if (pressHapticFired && performance.now() - pressHapticAt < PRESS_CLICK_WINDOW_MS) {
            pressHapticFired = false;
            pressHapticAt = 0;
            return;
          }
          pressHapticFired = false;
          pressHapticAt = 0;
          fireInteractionHaptic("tap");
        }
      };
      const onPointerCancel = () => {
        cancelPendingPress();
        pressHapticFired = false;
        pressHapticAt = 0;
      };
      const onChange = (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target === null) return;
        if (target.matches('input[type="checkbox"], input[type="radio"], select') || target.closest('[role="switch"]')) {
          fireInteractionHaptic("toggle");
        }
      };
      const RANGE_HAPTIC_MIN_INTERVAL_MS = 65;
      let lastRangeHapticAt = 0;
      const onInput = (event) => {
        const target = event.target instanceof HTMLInputElement ? event.target : null;
        if (target !== null && target.type === "range") {
          const now = Date.now();
          if (now - lastRangeHapticAt >= RANGE_HAPTIC_MIN_INTERVAL_MS) {
            lastRangeHapticAt = now;
            triggerNativeHaptic("detent");
          }
        }
      };
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("pointermove", onPointerMove, { capture: true, passive: true });
      document.addEventListener("pointerup", onPointerUp, true);
      document.addEventListener("pointercancel", onPointerCancel, true);
      document.addEventListener("click", onClick, true);
      document.addEventListener("change", onChange, true);
      document.addEventListener("input", onInput, true);
      cleanups.push(() => {
        cancelPendingPress();
        document.removeEventListener("pointerdown", onPointerDown, true);
        document.removeEventListener("pointermove", onPointerMove, true);
        document.removeEventListener("pointerup", onPointerUp, true);
        document.removeEventListener("pointercancel", onPointerCancel, true);
        document.removeEventListener("click", onClick, true);
        document.removeEventListener("change", onChange, true);
        document.removeEventListener("input", onInput, true);
      });
      const drawerObserver = new MutationObserver((records) => {
        for (const r of records) {
          if (r.type === "attributes" && r.attributeName === "data-mobile-nav-drawer-open") {
            if (!shouldFireDrawerThreshold(lastInteractionHapticAt, performance.now())) return;
            triggerNativeHaptic("threshold");
            break;
          }
        }
      });
      if (document.body) {
        drawerObserver.observe(document.body, { attributes: true, attributeFilter: ["data-mobile-nav-drawer-open"] });
        cleanups.push(() => drawerObserver.disconnect());
      }
    }
    const observedStrips = /* @__PURE__ */ new Set();
    const resizeObs = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target instanceof HTMLElement) updateStripFade(entry.target);
      }
    }) : null;
    let stripFadeFrame = 0;
    const pendingFadeStrips = /* @__PURE__ */ new Set();
    const flushStripFade = () => {
      stripFadeFrame = 0;
      for (const el of pendingFadeStrips) updateStripFade(el);
      pendingFadeStrips.clear();
    };
    const onStripScroll = (event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches(HORIZONTAL_STRIP_SELECTOR)) return;
      pendingFadeStrips.add(target);
      if (stripFadeFrame !== 0) return;
      stripFadeFrame = requestAnimationFrame(flushStripFade);
    };
    document.addEventListener("scroll", onStripScroll, { capture: true, passive: true });
    cleanups.push(() => {
      document.removeEventListener("scroll", onStripScroll, true);
      if (stripFadeFrame !== 0) {
        cancelAnimationFrame(stripFadeFrame);
        stripFadeFrame = 0;
      }
    });
    const bindStrip = (el) => {
      if (!el.isConnected) return;
      updateStripFade(el);
      if (observedStrips.has(el)) return;
      observedStrips.add(el);
      resizeObs?.observe(el);
    };
    const pruneStrips = () => {
      for (const el of observedStrips) {
        if (!el.isConnected) {
          observedStrips.delete(el);
          resizeObs?.unobserve(el);
        }
      }
    };
    const bindAllStrips = () => {
      pruneStrips();
      for (const el of document.querySelectorAll(HORIZONTAL_STRIP_SELECTOR)) {
        bindStrip(el);
      }
    };
    bindAllStrips();
    const pendingStrips = /* @__PURE__ */ new Set();
    let scanTimer = null;
    const scheduleStripFlush = () => {
      if (scanTimer !== null) return;
      scanTimer = window.setTimeout(() => {
        scanTimer = null;
        pruneStrips();
        if (pendingStrips.size > 0) {
          const batch = Array.from(pendingStrips);
          pendingStrips.clear();
          for (const el of batch) bindStrip(el);
        }
      }, 250);
    };
    const collectStripCandidates = (node) => {
      if (!(node instanceof HTMLElement)) return false;
      let found = false;
      if (node.matches(HORIZONTAL_STRIP_SELECTOR)) {
        pendingStrips.add(node);
        found = true;
      }
      if (node.childElementCount > 0) {
        for (const child of node.querySelectorAll(HORIZONTAL_STRIP_SELECTOR)) {
          pendingStrips.add(child);
          found = true;
        }
      }
      return found;
    };
    const domObs = new MutationObserver((records) => {
      let shouldFlush = false;
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        const target = rec.target;
        if (target instanceof Element && target.closest("[data-chat-flow]") !== null) continue;
        for (let j = 0; j < rec.addedNodes.length; j += 1) {
          if (collectStripCandidates(rec.addedNodes[j])) shouldFlush = true;
        }
        if (!shouldFlush && rec.removedNodes.length > 0 && observedStrips.size > 0) {
          for (const el of observedStrips) {
            if (!el.isConnected) {
              shouldFlush = true;
              break;
            }
          }
        }
      }
      if (shouldFlush) scheduleStripFlush();
    });
    if (document.body) {
      domObs.observe(document.body, { childList: true, subtree: true });
    }
    cleanups.push(() => {
      domObs.disconnect();
      resizeObs?.disconnect();
      observedStrips.clear();
      pendingStrips.clear();
      if (scanTimer !== null) clearTimeout(scanTimer);
    });
    return () => {
      for (const stop of cleanups) stop();
    };
  }, "dsh-web-mobile: native bridge & edge fade");
}

// tavern-plugin/packages/dsh-web-mobile/src/client/core/layout-compat.ts
function panelSelectorOf(layout) {
  if (typeof layout !== "object" || layout === null) return null;
  const select = layout.selectPanel;
  if (typeof select !== "function") return null;
  return () => {
    ;
    select.call(layout, null);
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/client/effects/panel-exit.ts
var PANEL_ROW_ACTIVE = '[class*="panelRow"][aria-current="page"]';
var panelLeaving = false;
var panelLeavingOwner = null;
function panelOwnsMainArea() {
  return document.querySelector(PANEL_ROW_ACTIVE) !== null;
}
function panelViewOpen() {
  return !panelLeaving && panelOwnsMainArea();
}
var PANEL_EXIT_ATTR = "data-mobile-panel-exit";
var PANEL_EXIT_FALLBACK_MS = 2e3;
var PANEL_GHOST_VALUE = "panel-ghost";
var PANEL_GHOST_MS = 280;
var PANEL_ELEMENT_SELECTOR = '[data-mobile-nav="frame"] [class*="_centerCol"] > * > *';
var PANEL_SUBPAGE_BACK = 'section[data-plugin-panel] button[class*="_moreBack"],section[data-plugin-panel] [data-plugin-detail] button[class*="_crumb"],section[data-plugin-panel] [data-plugin-item-detail] button[class*="_crumb"],section[data-plugin-panel] [data-plugin-row-detail] button[class*="_crumb"]';
function createPanelExit(layout) {
  const selectPanel = panelSelectorOf(layout);
  const supported = selectPanel !== null;
  let leaving = false;
  let disposed = false;
  let exitTimer = null;
  let settleRaf = 0;
  let ghost = null;
  let ghostTimer = null;
  let ghostEnd = null;
  let ghostCancel = null;
  const owner = Symbol("panel-exit");
  function revealAnimations() {
    const frame = getFrame();
    if (frame === null) return [];
    const running = [];
    for (const center of frame.querySelectorAll('[class*="_centerCol"]')) {
      const target = center.firstElementChild?.firstElementChild;
      if (!(target instanceof HTMLElement)) continue;
      for (const animation of target.getAnimations()) {
        if (animation.playState !== "idle") running.push(animation);
      }
    }
    return running;
  }
  function finishMain() {
    if (!leaving) return;
    if (exitTimer !== null) {
      window.clearTimeout(exitTimer);
      exitTimer = null;
    }
    if (settleRaf !== 0) {
      cancelAnimationFrame(settleRaf);
      settleRaf = 0;
    }
    if (panelLeavingOwner === owner) {
      const frame = getFrame();
      if (frame !== null) frame.removeAttribute(PANEL_EXIT_ATTR);
      panelLeaving = false;
      panelLeavingOwner = null;
    }
    leaving = false;
  }
  function finishGhost() {
    if (ghostTimer !== null) {
      window.clearTimeout(ghostTimer);
      ghostTimer = null;
    }
    const el = ghost;
    ghost = null;
    if (el === null) return;
    if (ghostEnd !== null) el.removeEventListener("animationend", ghostEnd, true);
    if (ghostCancel !== null) el.removeEventListener("animationcancel", ghostCancel, true);
    ghostEnd = null;
    ghostCancel = null;
    el.remove();
  }
  function armExit(attempt) {
    if (disposed || !leaving) return;
    const animations = revealAnimations();
    if (animations.length === 0) {
      if (attempt < 2) {
        settleRaf = requestAnimationFrame(() => {
          settleRaf = 0;
          armExit(attempt + 1);
        });
        return;
      }
      finishMain();
      return;
    }
    let longest = 0;
    for (const animation of animations) {
      const timing = animation.effect?.getTiming();
      const delay = typeof timing?.delay === "number" ? timing.delay : 0;
      const duration = typeof timing?.duration === "number" ? timing.duration : 0;
      const iterations = typeof timing?.iterations === "number" ? timing.iterations : 1;
      longest = Math.max(longest, delay + duration * iterations);
      void animation.finished.then(
        () => finishMain(),
        () => finishMain()
      );
    }
    exitTimer = window.setTimeout(
      finishMain,
      Math.min(PANEL_EXIT_FALLBACK_MS, Math.max(250, longest + 200))
    );
  }
  function panelElement() {
    if (!panelOwnsMainArea()) return null;
    const el = document.querySelector(PANEL_ELEMENT_SELECTOR);
    return el instanceof HTMLElement ? el : null;
  }
  function subpageControl(open = false) {
    if (!open && !panelOwnsMainArea()) return null;
    const el = document.querySelector(PANEL_SUBPAGE_BACK);
    return el instanceof HTMLElement ? el : null;
  }
  function subpageOpen() {
    return subpageControl() !== null;
  }
  function freezePanel(panel) {
    finishGhost();
    const ghost2 = document.createElement("div");
    ghost2.dataset.mobileNav = PANEL_GHOST_VALUE;
    ghost2.setAttribute("aria-hidden", "true");
    ghost2.setAttribute("inert", "");
    ghost2.inert = true;
    ghost2.append(panel.cloneNode(true));
    const frame = getFrame();
    (frame ?? document.body).append(ghost2);
    return ghost2;
  }
  const exit = () => {
    if (disposed || !supported || leaving) return;
    leaving = true;
    panelLeaving = true;
    panelLeavingOwner = owner;
    const frame = getFrame();
    if (frame !== null) frame.setAttribute(PANEL_EXIT_ATTR, "");
    const panel = panelElement();
    const reduceMotion = isReducedMotion();
    ghost = panel === null || reduceMotion ? null : freezePanel(panel);
    try {
      selectPanel();
    } finally {
      settleRaf = requestAnimationFrame(() => {
        settleRaf = 0;
        armExit(0);
      });
      if (ghost !== null) {
        const owned = ghost;
        ghostEnd = (event) => {
          if (event.animationName === "dsh-web-mobile-panel-ghost-out") finishGhost();
        };
        owned.addEventListener("animationend", ghostEnd, true);
        ghostCancel = (event) => {
          if (event.animationName === "dsh-web-mobile-panel-ghost-out") finishGhost();
        };
        owned.addEventListener("animationcancel", ghostCancel, true);
        ghostTimer = window.setTimeout(finishGhost, PANEL_GHOST_MS + 120);
      }
    }
  };
  const back = () => {
    if (disposed || !supported || leaving) return;
    const control = subpageControl();
    if (control !== null) {
      control.click();
      return;
    }
    exit();
  };
  function dispose() {
    disposed = true;
    finishMain();
    finishGhost();
  }
  return {
    exit,
    back,
    panelOpen: panelOwnsMainArea,
    subpageOpen,
    task: createPanelBackExitTask(exit, supported, back, subpageControl),
    dispose
  };
}
function createPanelBackExitTask(exitPanel, supported, backOneLevel, subpageControl) {
  let rootArmed = false;
  let extraArmed = 0;
  let lastControl = null;
  let justClimbed = false;
  let listening = false;
  let selfBackPending = false;
  let selfBackTimer = null;
  function clearSelfBack() {
    selfBackPending = false;
    if (selfBackTimer !== null) {
      window.clearTimeout(selfBackTimer);
      selfBackTimer = null;
    }
  }
  function selfBack() {
    selfBackPending = true;
    if (selfBackTimer !== null) window.clearTimeout(selfBackTimer);
    selfBackTimer = window.setTimeout(clearSelfBack, 1200);
    try {
      history.back();
    } catch {
      clearSelfBack();
    }
  }
  function pushEntry() {
    try {
      history.pushState({ mobilePanelExit: true }, "");
      return true;
    } catch {
      return false;
    }
  }
  function armRoot() {
    if (!supported || rootArmed) return;
    if (pushEntry()) rootArmed = true;
  }
  function armExtra() {
    if (!supported) return;
    if (pushEntry()) extraArmed += 1;
  }
  function levelOf(control) {
    if (control === null) return 0;
    return control.className.includes("_moreBack") ? 1 : 2;
  }
  function onPopState() {
    if (selfBackPending) {
      clearSelfBack();
      return;
    }
    if (extraArmed > 0) extraArmed -= 1;
    else if (rootArmed) rootArmed = false;
    else return;
    if (panelViewOpen() && subpageControl() !== null) {
      justClimbed = true;
      backOneLevel();
      return;
    }
    if (panelViewOpen()) exitPanel();
  }
  function listen() {
    if (listening) return;
    window.addEventListener("popstate", onPopState);
    listening = true;
  }
  function unlisten() {
    if (!listening) return;
    window.removeEventListener("popstate", onPopState);
    listening = false;
  }
  return {
    name: "panel-back-exit",
    scopes: ["*"],
    /*
     * Entries are pushed BEFORE a back press, never after: this WebView drops a
     * pushState issued in the same task as a same-document traversal (measured
     * 2026-10-20 three ways — inside popstate, from the reconciler rAF right
     * after it, and from a setTimeout(0) task). So the panel pushes one entry
     * for itself, and one more for every host subpage level it descends into;
     * a back press then merely consumes what is already there.
     */
    ensure: () => {
      if (!supported) return;
      listen();
      if (!panelViewOpen()) {
        if (rootArmed) {
          rootArmed = false;
          selfBack();
        }
        lastControl = null;
        justClimbed = false;
        return;
      }
      armRoot();
      const control = subpageControl(true);
      const previous = levelOf(lastControl);
      const current = levelOf(control);
      if (current === previous) return;
      const climbed = justClimbed;
      justClimbed = false;
      lastControl = control;
      if (current > previous) {
        if (!climbed) armExtra();
        return;
      }
      if (!climbed && extraArmed > 0) {
        extraArmed -= 1;
        selfBack();
      }
    },
    dispose: () => {
      unlisten();
      clearSelfBack();
      if (rootArmed) {
        rootArmed = false;
        selfBack();
      }
    }
  };
}
function installPanelRowExit(ctx, exitPanel) {
  installMobileEffect(ctx, "dsh-web-mobile: panel row returns to conversation", () => {
    const onClick = (event) => {
      const target = event.target;
      if (!(target instanceof Element) || typeof target.closest !== "function") return;
      const row = target.closest('[class*="panelRow"]');
      if (row === null) return;
      if (row.getAttribute("aria-current") !== "page") return;
      event.preventDefault();
      event.stopPropagation();
      exitPanel();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  });
}

// tavern-plugin/packages/dsh-web-mobile/src/client/index.tsx
var inject = ["slots", "layout", "locale", "sessions"];
var SWAP_RESTORE_MS = 1e4;
var scrollWindow = window;
var scrollState = scrollWindow.__dshaMobileScrollState instanceof WeakMap ? scrollWindow.__dshaMobileScrollState : scrollWindow.__dshaMobileScrollState = /* @__PURE__ */ new WeakMap();
function conversationScrollers() {
  return [...document.querySelectorAll('[data-conversation-scroll], [data-mobile-nav="frame"] [class*="scrollBody"]')];
}
function rememberConversationScroll() {
  for (const element of conversationScrollers()) {
    if (element.scrollTop > 0) {
      const saved = { top: element.scrollTop, savedAt: Date.now(), url: location.href };
      scrollState.set(element, saved);
      scrollWindow.__dshaMobileLastScroll = saved;
    } else scrollState.delete(element);
  }
}
function restoreConversationScroll() {
  for (const element of conversationScrollers()) {
    const saved2 = scrollState.get(element);
    scrollState.delete(element);
    if (!saved2 || Date.now() - saved2.savedAt > SWAP_RESTORE_MS || saved2.url !== location.href) continue;
    requestAnimationFrame(() => {
      if (element.isConnected && saved2.url === location.href && Date.now() - saved2.savedAt <= SWAP_RESTORE_MS && element.scrollTop === 0)
        element.scrollTop = saved2.top;
    });
  }
  const saved = scrollWindow.__dshaMobileLastScroll;
  if (saved === void 0) return;
  let tries = 0;
  const attempt = () => {
    tries += 1;
    if (saved.url !== location.href || Date.now() - saved.savedAt > SWAP_RESTORE_MS) return;
    const element = document.querySelector('[class*="scrollBody"]');
    if (element !== null && element.scrollTop === 0 && element.scrollHeight >= saved.top + element.clientHeight) {
      element.scrollTop = saved.top;
      return;
    }
    if (tries < 30) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}
function apply(ctx) {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), "dsh-web-mobile: dictionaries");
  ctx.effect(() => {
    for (const stale of document.querySelectorAll('style[data-plugin-css="dsh-web-mobile/mobile.css"]')) {
      stale.remove();
    }
    const tag = document.createElement("style");
    tag.dataset.plugin = "dsh-web-mobile";
    tag.dataset.pluginCss = "dsh-web-mobile/mobile.css";
    tag.textContent = MOBILE_CSS;
    document.head.appendChild(tag);
    restoreConversationScroll();
    return () => {
      rememberConversationScroll();
      tag.remove();
    };
  }, "dsh-web-mobile: styles");
  const panelExit = createPanelExit(ctx.layout);
  ctx.effect(() => {
    const stops = [
      installFrameController(),
      installReconciler(ctx),
      registerReconcileTasks(ctx, panelExit),
      // Last: stop the tasks before releasing the exit instance they drive.
      () => panelExit.dispose()
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, "dsh-web-mobile: reconciler infrastructure");
  installRightDrawerMarker(ctx);
  installDrawerOpenMarker(ctx);
  installSelectionChromeYield(ctx);
  installOverlayInteractions(ctx);
  installPanelRowExit(ctx, panelExit.exit);
  installSidebarSwipe(ctx, openFilesPanel);
  installComposerKeyboardGuard(ctx);
  installComposerClearance(ctx);
  installDocumentScrollLock(ctx);
  installQuestionFullscreen(ctx);
  installChatJump(ctx);
  installComposerPlusToggle(ctx);
  installModelMenuAnchor(ctx);
  installShortcutModalKeyboardGuard(ctx);
  installModelMenuKeyboardGuard(ctx);
  installComposerPasteGuard(ctx);
  installComposerEnterNewline(ctx);
  installFocusGestureGuard(ctx);
  installAttachmentMention(ctx);
  installPhoneChrome(ctx);
  installFileShare(ctx);
  installNativeBridge(ctx);
  ctx.slots.inject("conversation.session.header.actions", () => ctx.slots.register({
    name: "conversation.session.header.actions",
    id: "mobile-nav-toggle",
    order: 10,
    locale: NS,
    inject: () => ({
      toggleSidebar: () => toggleDrawer(ctx)
    })
  }, MobileNavToggle));
}
return module.exports;
} });
