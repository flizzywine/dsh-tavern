// base — split from src/client/mobile.css.ts (2026-08-16), order preserved.
// Do not reorder: styles/index.ts concatenates in this exact order.

export const BASE_CSS = `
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
  transition: opacity var(--dsh-ui-motion-dur-slow) var(--dsh-ui-motion-ease-standard);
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

`
