// @include modules/start-catalog.js
function useTavernHeaderItems() {
	const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot, displayPreferences.snapshot);
	const value = preferences && preferences.headerItems;
	return value && Array.isArray(value.items) ? value : TAVERN_HEADER_DEFAULT;
}

// @include modules/start-icons.js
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

function tavernLauncherIcon(option) {
  const name = TAVERN_LAUNCHER_ICONS.get(option.id);
  if (!name) return tavernStartIcon(option.id, option, 24);
  return React.createElement('svg', {
    width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, React.createElement('path', { d: tavernMenuPaths[name] }));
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
    const group = TAVERN_START_GROUPS.findIndex(([, ids]) => ids.includes(first));
    const session = group === 0;
    const library = group === 1 || group === 2;
    const layout = session ? 'session' : library ? 'library' : 'list';
    const columns = session ? Math.min(2, options.length) : options.length;
    return h(Section, { key: first, title: tr(title), variant: session ? 'plain' : 'settings' },
      h(Grid, {
        className: 'dsh-tavern-start-grid', 'data-layout': layout, min: 124, gap: session ? 10 : 0,
        style: session || library ? { gridTemplateColumns: 'repeat(' + columns + ', minmax(0, 1fr))' } : undefined,
      }, options.map(option => {
        const label = tr(option.label);
        return h('button', {
          key: option.id, type: 'button', className: 'dsh-tavern-start-card',
          disabled: option.disabled === true, title: label, onClick: () => onNewTab(option.id),
        },
        h('span', { className: 'dsh-tavern-start-icon', 'aria-hidden': true }, tavernLauncherIcon(option)),
        h('span', { className: 'dsh-tavern-start-label' }, label),
        session && tavernSessionArt(option.id));
      }))
    );
  }));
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
// full-screen panel is open, the top strip's [data-sidebar-right-toggle] renders as 「‹ 返回」 (tavern.css),
// paired with compact tabs, a multi-tab overview popover, system back-key (popstate) and fallback right-swipe collapse.
const TAVERN_PHONE_PANEL_QUERY = DSH_PHONE_MEDIA_QUERY, TAVERN_PHONE_PANEL_GUARD_MS = 5000, TAVERN_PHONE_PANEL_GESTURE_MS = 1500;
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
const TAVERN_TAB_OVERFLOW_THRESHOLD_PX = 2, TAVERN_TAB_SWITCHER_MIN_COUNT = 3;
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
 const tNewTab = () => globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建";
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
 function createChevronSvg() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  const path = doc.createElementNS(ns, "path");
  path.setAttribute("d", "M2.5 4.25L6 7.75L9.5 4.25");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.6");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  return svg;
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
 function positionPopover(strip, popover) {
  try {
   const rect = strip.getBoundingClientRect();
   const vh = (view.visualViewport && view.visualViewport.height) || view.innerHeight || 640;
   const top = Math.max(8, Math.min(Math.round(rect.bottom + 6), Math.max(8, vh - 160)));
   popover.style.top = `${top}px`;
   popover.style.maxHeight = `${Math.max(140, Math.min(380, Math.round(vh - top - 12)))}px`;
  } catch (_) {
   popover.style.top = "52px";
  }
 }
 function renderPopoverList() {
  if (!openPopover) return;
  const { strip, popover, listEl, titleEl, addBtn } = openPopover;
  if (!strip.isConnected || !isNarrow()) { closePopover(false); return; }
  const rightPanel = typeof strip.closest === "function" ? strip.closest("[data-sidebar-right-panel]") : null;
  if (rightPanel && (!rightPanel.hasAttribute("data-sidebar-right-open") || rightPanel.getAttribute("data-sidebar-right-open") === "false")) {
   closePopover(false);
   return;
  }
  const tabsEl = strip.querySelector("[data-dockkit-strip-tabs]");
  const tabs = tabsEl ? Array.from(tabsEl.querySelectorAll('[role="tab"]')) : [];
  if (tabs.length <= 1) { closePopover(false); return; }
  positionPopover(strip, popover);
  titleEl.textContent = `${tTabsTitle()} (${tabs.length})`;
  const hostAdd = strip.querySelector("[data-dockkit-add-tab]");
  addBtn.hidden = !hostAdd;
  listEl.textContent = "";
  for (const tab of tabs) {
   const info = readTavernDockTabInfo(tab);
   if (!info) continue;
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
  const addBtn = doc.createElement("button");
  addBtn.type = "button";
  addBtn.className = "dsh-tavern-mobile-tab-popover-add";
  addBtn.textContent = `+ ${tNewTab()}`;
  addBtn.addEventListener("click", () => {
   const hostAdd = strip.querySelector("[data-dockkit-add-tab]");
   closePopover(false);
   if (hostAdd && typeof hostAdd.click === "function") {
    try { hostAdd.click(); } catch (_) {}
   }
  });
  head.appendChild(titleEl);
  head.appendChild(addBtn);
  const listEl = doc.createElement("div");
  listEl.className = "dsh-tavern-mobile-tab-popover-list";
  listEl.setAttribute("role", "list");
  popover.appendChild(head);
  popover.appendChild(listEl);
  doc.body.appendChild(backdrop);
  doc.body.appendChild(popover);
  openPopover = { strip, backdrop, popover, listEl, titleEl, addBtn };
  const st = stripStates.get(strip);
  if (st && st.switcherBtn) st.switcherBtn.setAttribute("aria-expanded", "true");
  renderPopoverList();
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
  btn.appendChild(createChevronSvg());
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
  const overflow = syncTavernStripFade(tabsEl);
  const inRightPanel = Boolean(strip.closest && strip.closest("[data-sidebar-right-panel]"));
  const shouldShow = inRightPanel && isNarrow() && (tabs.length >= TAVERN_TAB_SWITCHER_MIN_COUNT || (tabs.length >= 2 && overflow));
  if (shouldShow) {
   const btn = ensureSwitcherButton(strip, state);
   const countEl = btn.querySelector(".dsh-tavern-mobile-tab-count");
   const nextCount = String(tabs.length);
   if (countEl && countEl.textContent !== nextCount) countEl.textContent = nextCount;
   const nextAria = tTabsAria(tabs.length);
   if (btn.getAttribute("aria-label") !== nextAria) btn.setAttribute("aria-label", nextAria);
   if (btn.hidden) btn.hidden = false;
   // 显示按钮后横宽可能略微收窄，复检一次边缘渐隐。
   syncTavernStripFade(tabsEl);
  } else {
   if (state.switcherBtn && !state.switcherBtn.hidden) state.switcherBtn.hidden = true;
   if (!isNarrow() && state.switcherBtn) {
    try { state.switcherBtn.remove(); } catch (_) {}
    state.switcherBtn = null;
   }
   if (openPopover && openPopover.strip === strip) closePopover(false);
  }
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
