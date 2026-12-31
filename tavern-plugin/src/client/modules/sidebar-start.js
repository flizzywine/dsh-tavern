// @include modules/start-catalog.js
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
const TAVERN_PHONE_SWIPE_VELOCITY = 0.45, TAVERN_PHONE_SWIPE_VEL_MIN_DX = 32;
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
  if (sel && !sel.isCollapsed && String(sel.toString() || "").length > 0) return true;
 } catch (_) {}
 for (let node = target; node && node !== boundary; node = node.parentElement) {
  if (node.nodeType !== 1) continue;
  const tag = String(node.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || node.isContentEditable) return true;
  if (typeof node.getAttribute === "function") {
   if (node.getAttribute("role") === "slider" || node.hasAttribute("data-swipe-ignore") || node.hasAttribute("data-dockkit-strip-tabs")) return true;
  }
  if (Math.abs(node.scrollLeft || 0) > 1 && node.scrollWidth > node.clientWidth + 2) {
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
// Remain 1:1 under the finger until the last fifth of travel. The slope
// reaches the boundary continuously and excess drag never reveals a gap.
function tavernDrawerTravel(distance, width) {
 const edge = width * 0.8;
 if (distance <= edge) return Math.max(0, distance);
 const range = width - edge;
 return edge + range * (1 - Math.exp(-(distance - edge) / range));
}

// Invert the edge resistance once when catching an in-flight drawer.
// Applying travel directly to the painted offset would damp it twice.
function tavernDrawerGrab(position, width) {
 const edge = width * 0.8, range = width - edge;
 return position <= edge ? position : edge - range * Math.log(Math.max(1e-6, (width - position) / range));
}

// Normalized critically damped spring x(t) = 1 - (1 + (w-v)t) exp(-wt).
// Compute once on release. CSS interpolates on the compositor at the actual
// display rate, without scheduling JS work on each frame of the settling tail.
function tavernDrawerRelease(distance, velocity, linear) {
 const speed = Math.max(0, Math.min(3, velocity));
 const duration = Math.round(Math.max(145, Math.min(340, 145 + 10 * Math.sqrt(distance) - 29 * speed)));
 const w = 8;
 const v = Math.min(w, speed * duration / Math.max(1, distance));
 if (!linear) return { duration, easing: "cubic-bezier(.2,.65,.24,1)" };
 const points = [];
 const end = 1 - (1 + w - v) * Math.exp(-w);
 for (let i = 0; i <= 40; i++) {
  const t = i / 40;
  points.push(Math.round(100000 * (1 - (1 + (w - v) * t) * Math.exp(-w * t)) / end) / 100000);
 }
 return { duration, easing: "linear(" + points.join(",") + ")" };
}

function installTavernPhonePanelSwipe(options) {
 const view = options.view, doc = options.doc, narrow = options.narrow, isOpen = options.isOpen, collapse = options.collapse;
 if (!doc || typeof doc.addEventListener !== "function") return () => {};
 let track = null, draggedPointer = null;
 const releases = new Map();
 const linear = Boolean(view.CSS?.supports?.("transition-timing-function", "linear(0, 1)"));
 function clearRelease(el) {
  const release = releases.get(el);
  if (!release) return;
  view.clearTimeout(release.timer);
  el.style.removeProperty(release.name);
  releases.delete(el);
 }
 function settle(current, closing, speed) {
  if (!current.layers || reducedMotion()) return;
  const distance = closing ? current.width - current.painted : current.painted;
  if (distance < 1) return;
  const { duration, easing } = tavernDrawerRelease(distance, closing ? speed : -speed, linear);
  // Limit the override to this direction. An immediate reopen uses the
  // standard entry curve even before the previous release is cleaned up.
  const name = closing ? "--dsh-drawer-exit" : "--dsh-drawer-return";
  const transition = "transform " + duration + "ms " + easing + ", visibility 0s " + (closing ? duration : 0) + "ms";
  for (const { el } of current.layers) {
   el.style.setProperty(name, transition);
   releases.set(el, { name, timer: view.setTimeout(() => clearRelease(el), duration + 60) });
  }
 }
 const reducedMotion = () => {
  try {
   if (doc && doc.documentElement && doc.documentElement.getAttribute("data-dsh-motion") === "reduced") return true;
   return typeof dshReducedMotion === "function" ? dshReducedMotion() : false;
  } catch (_) { return false; }
 };
 function reset() {
  if (!track) return;
  if (track.frame) view.cancelAnimationFrame(track.frame);
  for (const { el, transform, priority, transition } of track.layers || []) {
   el.style.transition = transition;
   el.style.setProperty("transform", transform, priority);
  }
  track = null;
 }
 function paintDrag() {
  track.frame = 0;
  const { direction, origin, lastX, startX } = track;
  track.painted = tavernDrawerTravel(direction * (origin + lastX - startX), track.width);
  const offset = direction * track.painted;
  for (const { el } of track.layers) el.style.setProperty("transform", `translate3d(${offset}px, 0, 0)`, "important");
 }
 function onPointerDown(event) {
  draggedPointer = null;
  if (track) reset();
  if (!event || !narrow.matches || event.pointerType !== "touch" || event.isPrimary === false) return;
  const target = event.target;
  const left = options.closeLeft && target?.closest?.('[data-sidebar-drawer]:not([data-sidebar-collapsed]) > [class*="_sidebarCol"]');
  const panelEl = left || target?.closest?.('[data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]');
  if (!panelEl || (!left && !isOpen()) || doc.body?.classList.contains("dsh-tavern-picker-open")) return;
  if (doc.querySelector('[data-mobile-nav="frame"]')) return;
  // The host marks the entire mobile navigation drawer as a modal.
  // Only a nested dialog/menu should take precedence over its swipe.
  if (left && (!target.closest(".dsh-tavern-sidebar") || target.closest('[role="dialog"]:not([data-shortcut-modal="sidebar"]), [role="menu"]'))) return;
  const direction = left ? -1 : 1;
  const now = Number(event.timeStamp) || Date.now();
  track = { direction, origin: 0, peak: 0, painted: 0, speed: 0, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastTime: now, velX: 0, locked: false, panelEl, target: event.target, frame: 0 };
 }
 function onPointerMove(event) {
  if (!track || !event || event.pointerId !== track.pointerId) return;
  const dx = track.direction * (event.clientX - track.startX), dy = event.clientY - track.startY;
  if (!track.locked) {
   if (Math.hypot(dx, dy) < TAVERN_PHONE_SWIPE_LOCK_PX) return;
   // Taps and vertical scrolling never read ancestor layout or change panel styles.
   if (dx <= Math.abs(dy) * 1.2 || tavernPhonePanelSwipeBlocked(track.target, track.panelEl, view)) {
    reset();
    return;
   }
   track.locked = true;
   track.width = Math.max(1, Number(view.innerWidth) || 390);
   if (!reducedMotion()) {
    // Move the same dock layers the host transitions on close. Moving their
    // parent would snap it back to zero before the host slide even starts.
    const layers = track.direction < 0 ? [track.panelEl] : [...track.panelEl.querySelectorAll('[data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]')];
    if (!layers.length) layers.push(track.panelEl);
    // Grabbing an opening or rebounding drawer starts at its painted position.
    const matrix = view.getComputedStyle(layers[0]).transform;
    if (matrix && matrix !== "none" && view.DOMMatrixReadOnly) track.origin = new view.DOMMatrixReadOnly(matrix).m41;
    track.layers = layers.map(el => ({ el, transform: el.style.transform, priority: el.style.getPropertyPriority("transform"), transition: el.style.transition }));
    track.painted = Math.max(0, track.direction * track.origin);
    track.origin = track.direction * tavernDrawerGrab(track.painted, track.width);
    for (const { el } of track.layers) {
     clearRelease(el);
     if (track.painted) el.style.setProperty("transform", `translate3d(${track.direction * track.painted}px, 0, 0)`, "important");
     el.style.transition = "none";
    }
   }
  }
  const now = Number(event.timeStamp) || Date.now(), dt = now - track.lastTime;
  if (dt > 0) {
   track.velX = track.direction * (event.clientX - track.lastX) / dt;
   // Time-based filtering keeps 60 Hz and 120 Hz flicks comparable.
   const sample = Math.max(-3, Math.min(3, track.velX));
   track.speed += (sample - track.speed) * (1 - Math.exp(-dt / 24));
  }
  track.peak = Math.max(track.peak, dx);
  track.lastX = event.clientX; track.lastTime = now;
  if (track.layers && !track.frame) track.frame = view.requestAnimationFrame(paintDrag);
 }
 function onPointerEnd(event) {
  if (!track || !event || event.pointerId !== track.pointerId) return;
  const current = track;
  if (!current.locked || !narrow.matches || !current.panelEl.isConnected) { reset(); return; }
  const released = event.type === "pointerup";
  if (released) draggedPointer = current.pointerId;
  const dx = current.direction * (event.clientX - current.startX);
  const age = Math.max(0, (Number(event.timeStamp) || Date.now()) - current.lastTime);
  const speed = released ? current.speed * Math.max(0, 1 - age / 90) : 0;
  const distOk = dx >= Math.max(TAVERN_PHONE_SWIPE_MIN_PX, current.width * TAVERN_PHONE_SWIPE_DIST_RATIO);
  const velOk = dx >= TAVERN_PHONE_SWIPE_VEL_MIN_DX && speed >= TAVERN_PHONE_SWIPE_VELOCITY;
  const reversed = age <= 100 && current.peak - dx > 12 && current.velX <= -TAVERN_PHONE_SWIPE_VELOCITY;
  const close = released && !reversed && (distOk || velOk);
  settle(current, close, speed);
  reset();
  if (!close) return;
  if (current.direction < 0) {
   if (current.panelEl.parentElement?.matches("[data-sidebar-drawer]:not([data-sidebar-collapsed])")) options.closeLeft();
  } else if (isOpen()) collapse();
 }
 function onClick(event) {
  if (draggedPointer === null || event.pointerId !== draggedPointer || event.pointerType !== "touch") return;
  draggedPointer = null;
  event.preventDefault();
  event.stopImmediatePropagation();
 }
 doc.addEventListener("click", onClick, true);
 view.addEventListener("blur", reset);
 doc.addEventListener("pointerdown", onPointerDown, { passive: true });
 doc.addEventListener("pointermove", onPointerMove, { passive: true });
 doc.addEventListener("pointerup", onPointerEnd, { passive: true });
 doc.addEventListener("pointercancel", onPointerEnd, { passive: true });
 return () => {
  reset();
  for (const el of releases.keys()) clearRelease(el);
  doc.removeEventListener("click", onClick, true);
  view.removeEventListener("blur", reset);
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
 const closeBtn = tab.querySelector("[data-dockkit-tab-close]");
 return {
  tab, title, id: tab.getAttribute("data-dockkit-tab"),
  active: tab.getAttribute("aria-selected") === "true",
  closeBtn: closeBtn && !closeBtn.disabled ? closeBtn : null,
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
 let disposed = false, rafId = 0, pendingAnimate = false;
 const stripStates = new Map();
 // DockKit mounts a fresh strip under the selected body on every tab switch.
 // Keep the page order and undo with the pane, never with a particular strip node.
 const phoneDocks = new Map();
 const panel = options.panel;
 const limit = 4;
 const isNarrow = () => Boolean(narrow && narrow.matches);
 const text = (key, fallback) => globalThis.__dshTavernT?.(key) ?? fallback;
 function currentStrip(strip) {
  const owner = strip.closest("[data-sidebar-right-panel]");
  return isNarrow() && owner?.hasAttribute("data-sidebar-right-open") && owner.getAttribute("data-sidebar-right-open") !== "false"
   && (!panel || owner.getAttribute("data-sidebar-right-session") === tavernPanelSessionId(panel));
 }
 function clearNotice(state) {
  view.clearTimeout(state.timer);
  state.notice?.remove();
  state.notice = null;
 }
 function notice(strip, state, message, undo) {
  clearNotice(state);
  const bar = doc.createElement("div");
  bar.className = "dsh-dock-notice";
  bar.setAttribute("role", "status");
  const label = doc.createElement("span");
  label.textContent = message;
  bar.appendChild(label);
  if (undo) {
   const btn = doc.createElement("button");
   btn.type = "button";
   btn.textContent = text("common.9fcefd8d", "撤销");
   btn.onclick = () => {
    clearNotice(state);
    if (currentStrip(state.strip)) undo();
   };
   bar.appendChild(btn);
   state.timer = view.setTimeout(() => clearNotice(state), 5000);
  }
  strip.appendChild(bar);
  state.notice = bar;
 }
 // Reopen through the owner so resource cleanup, deduplication and persisted layout stay in sync.
 function closePages(strip, state, removed, replacement) {
  const session = tavernPanelSessionId(panel);
  const paneId = strip.getAttribute("data-dockkit-strip");
  const last = !replacement && state.pages.length === 1;
  const previousId = replacement ? state.beforeAdd : removed[0].id;
  const order = state.order.filter(id => id !== replacement);
  // Closing a sole tab also collapses DockKit. Replace it with the guide in one operation.
  if (last && !state.guide) panel.openTab("guide", { replaceTab: removed[0].id });
  else for (const page of removed) panel.close(page.id);
  if (removed.some(({ record }) => !record || record.contentId.startsWith("sidebar://" + record.kind + "/content/"))) return;
  const after = panel.active()?.id;
  const names = removed.map(page => page.title).join("、");
  const message = replacement
   ? globalThis.__dshTavernT?.("sidebarStart.autoClosed", { p0: names }) ?? `已自动关闭「${names}」`
   : globalThis.__dshTavernT?.("sidebarStart.closed", { p0: names }) ?? `已关闭「${names}」`;
  notice(strip, state, message, () => {
   if (session !== tavernPanelSessionId(panel) || after !== panel.active()?.id) return;
   let replaceTab = replacement || (last ? state.guide?.id : undefined);
   // Reopened tabs have new ids. Restore both the strip slots and opening order,
   // including the case where the selected page itself was the oldest one.
   const restored = new Map();
   for (const { id, slot, record: { kind, contentId } } of removed.slice().sort((a, b) => a.slot - b.slot)) {
    if (contentId.startsWith("dsh-resource://")) panel.openResource(contentId, { paneId, replaceTab, kind, revealIfOpened: false });
    else panel.openTab(kind, { paneId, replaceTab });
    replaceTab = undefined;
    const opened = panel.active();
    if (opened?.kind !== kind) return;
    restored.set(id, opened.id);
    // Use the same placement action as a strip drag when available in the host.
    panel.actionsFor?.(session)?.placeTab?.(session, opened.id, paneId, slot);
   }
   state.order = order.map(id => restored.get(id) ?? id);
   if (previousId) panel.focus(restored.get(previousId) ?? previousId);
  });
 }
 function cancelStart(state) {
  const previous = state.pages.find(p => p.id === state.beforeAdd) || state.pages.at(-1);
  if (previous) previous.tab.click();
 }
 function installActions(strip, state) {
  const button = doc.createElement("button");
  button.type = "button";
  button.setAttribute("data-swipe-ignore", "true");
  button.onclick = event => {
   event.stopPropagation();
   if (!state.guide?.active) {
    state.beforeAdd = state.pages.find(p => p.active)?.id;
    (state.guide?.tab || strip.querySelector("[data-dockkit-add-tab]"))?.click();
   } else if (state.pages.length) cancelStart(state);
   else {
    const pane = strip.closest("[data-dockkit-pane]") || strip.parentElement;
    pane.querySelector(".dsh-tavern-start-search")?.focus();
   }
  };
  strip.appendChild(button);
  state.action = button;
  function onClick(event) {
   if (event.target.closest(".dsh-dock-notice")) return;
   clearNotice(state);
   if (!currentStrip(strip)) return;
   const close = event.target.closest("[data-dockkit-tab-close]");
   const page = close && state.pages?.find(p => p.closeBtn === close);
   if (close && page && panel) {
    event.stopPropagation();
    event.preventDefault();
    closePages(strip, state, [page]);
   } else if (event.target.closest("[data-sidebar-right-toggle]") && state.guide?.active && state.pages.length) {
    cancelStart(state);
   }
  }
  strip.addEventListener("click", onClick, true);
  return () => {
   strip.removeEventListener("click", onClick, true);
   button.remove();
  };
 }
 function syncActions(strip, state, infos) {
  const records = panel?.tabsIn?.(tavernPanelSessionId(panel)) || [];
  const byId = new Map(records.map(item => [item.id, item]));
  for (const info of infos) info.record = byId.get(info.id);
  const guide = infos.find(info => info.record ? info.record.kind === "guide" :
   info.tab.hasAttribute("data-dockkit-tab-quiet") || [text("common.79cc871c", "开始"), "开始", "Start"].includes(info.title));
  // Seed from the saved strip, then append only new ids. Focus and drags do not
  // make an old tab younger. Undo supplies the original order with remapped ids.
  const pages = infos.filter(info => info !== guide);
  pages.forEach((page, slot) => { page.slot = slot; });
  const prev = state.order;
  if (prev) {
   const rank = new Map(prev.map((id, i) => [id, i]));
   pages.sort((a, b) => (rank.get(a.id) ?? prev.length) - (rank.get(b.id) ?? prev.length));
  }
  state.order = pages.map(p => p.id);
  state.pages = pages;
  state.guide = guide;
  for (const info of infos) info.tab.toggleAttribute("data-dsh-temp-guide", info === guide && pages.length > 0);
  const mode = !guide?.active ? "add" : pages.length ? "cancel" : "search";
  const label = mode === "add" ? text("common.0cda8d1c", "新建") : mode === "cancel" ? text("common.4d0b4688", "取消") : text("common.f0409080", "搜索");
  const button = state.action;
  if (button.dataset.dshDockAction !== mode) button.dataset.dshDockAction = mode;
  if (button.textContent !== label) button.textContent = label;
  const back = strip.querySelector("[data-sidebar-right-toggle]");
  const backLabel = text("common.11d02415", "返回");
  if (back && back.dataset.dshDockLabel !== backLabel) back.dataset.dshDockLabel = backLabel;
  const open = currentStrip(strip);
  if (!open || (state.mode === "cancel" && mode !== "cancel")) clearNotice(state);
  state.mode = mode;
  if (!open) return;
  if (mode === "cancel" && pages.length >= limit && !state.notice) {
   const names = pages.slice(0, pages.length - limit + 1).map(p => p.title).join("、");
   notice(strip, state, globalThis.__dshTavernT?.("sidebarStart.willClose", { p0: names }) ?? `新开标签会关闭最早打开的「${names}」`);
  }
  // Revealing a page already in the pane leaves the temporary guide behind in DockKit.
  if (guide && !guide.active && pages.length && prev && state.beforeAdd) panel?.close(guide.id);
  // A restored desktop layout or a resize alone must never discard existing pages.
  if (!prev || !panel || pages.length <= limit) return;
  const added = pages.find(p => p.active && !prev.includes(p.id));
  if (!added) return;
  const victims = pages.filter(p => !p.active && p.closeBtn).slice(0, pages.length - limit);
  if (victims.length) closePages(strip, state, victims, added.id);
 }
 function cleanupStrip(strip, state) {
  clearPhoneDock(strip, state);
  if (state.tabsEl && state.onScroll) state.tabsEl.removeEventListener("scroll", state.onScroll);
  if (state.resizeObserver) { try { state.resizeObserver.disconnect(); } catch (_) {} }
  if (state.sliding) { try { state.sliding.dispose(); } catch (_) {} state.sliding = null; }
  stripStates.delete(strip);
 }
 function createDockSliding(strip, tabsEl) {
  if (typeof attachDomSlidingIndicator !== "function") return null;
  return attachDomSlidingIndicator(tabsEl, {
   doc,
   view,
   selector: '[role="tab"][aria-selected="true"]',
   watchTheme: true,
   observeResize: false, // syncOneStrip already tracks the strip and tab list together.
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
 function clearPhoneDock(strip, state) {
  strip.removeAttribute("data-dsh-phone-dock");
  const petStage = doc.getElementById("desktop-pet-stage");
  if (petStage && petStage.dataset && petStage.dataset.dshDockLowered === "1") {
   delete petStage.dataset.dshDockLowered;
   petStage.style.removeProperty("z-index");
  }
  if (doc.body?.classList.contains("dsh-tavern-phone-dock-open")) doc.body.classList.remove("dsh-tavern-phone-dock-open");
  for (const tab of strip.querySelectorAll("[data-dsh-tab-label]")) tab.removeAttribute("data-dsh-tab-label");
  strip.querySelector("[data-sidebar-right-toggle]")?.removeAttribute("data-dsh-dock-label");
  for (const tab of strip.querySelectorAll("[data-dsh-temp-guide]")) tab.removeAttribute("data-dsh-temp-guide");
  state.stopActions?.();
  state.stopPreview?.();
  state.stopPreview = null;
  state.active = null;
 }
 function installPreview(strip) {
  let timer, tip, origin, held;
  function clear() {
   view.clearTimeout(timer);
   tip?.remove();
   tip = origin = null;
  }
  function down(event) {
   clear();
   held = null;
   const tab = event.target.closest('[role="tab"]');
   if (!tab || event.target.closest("[data-dockkit-tab-close]") || event.button !== 0 || !event.isPrimary) return;
   origin = event;
   timer = view.setTimeout(() => {
    if (!tab.isConnected) return;
    held = tab;
    tip = doc.createElement("div");
    tip.className = "dsh-tavern-mobile-tab-preview";
    tip.textContent = readTavernDockTabInfo(tab).title;
    doc.body.appendChild(tip);
    const box = tab.getBoundingClientRect();
    tip.style.left = Math.max(6, Math.min(view.innerWidth - tip.offsetWidth - 6, box.left + (box.width - tip.offsetWidth) / 2)) + "px";
    const above = box.top - tip.offsetHeight - 6;
    tip.style.top = (above >= 0 ? above : box.bottom + 6) + "px";
   }, 440);
  }
  function move(event) {
   if (origin && Math.hypot(event.clientX - origin.clientX, event.clientY - origin.clientY) > 9) clear();
  }
  function up() {
   view.clearTimeout(timer);
   origin = null;
   if (tip) timer = view.setTimeout(clear, 850);
  }
  function click(event) {
   if (held && held.contains(event.target) && event.detail) {
    event.preventDefault();
    event.stopPropagation();
    held = null;
   }
  }
  function context(event) {
   if (event.target.closest('[role="tab"]')) event.preventDefault();
  }
  const handlers = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: clear, pointerleave: up, contextmenu: context, click };
  for (const [name, fn] of Object.entries(handlers)) strip.addEventListener(name, fn, true);
  return () => {
   clear();
   for (const [name, fn] of Object.entries(handlers)) strip.removeEventListener(name, fn, true);
  };
 }
 function syncPhoneDock(strip, state, tabs) {
  const rightPanel = strip.closest("[data-sidebar-right-panel]");
  const dockOpen = Boolean(rightPanel && rightPanel.getAttribute("data-sidebar-right-panel") === "fullscreen"
   && rightPanel.hasAttribute("data-sidebar-right-open") && rightPanel.getAttribute("data-sidebar-right-open") !== "false");
  // Lower #desktop-pet-stage directly instead of toggling a class on <body>,
  // which otherwise triggers a full-document style recalc + host-theme observer
  // on every mobile right-drawer open/close.
  const petStage = doc.getElementById("desktop-pet-stage");
  if (petStage) {
   if (dockOpen) {
    if (petStage.dataset.dshDockLowered !== "1") {
     petStage.dataset.dshDockLowered = "1";
     petStage.style.setProperty("z-index", "0", "important");
    }
   } else if (petStage.dataset.dshDockLowered === "1") {
    delete petStage.dataset.dshDockLowered;
    petStage.style.removeProperty("z-index");
   }
  }
  if (!state.stopPreview) {
   strip.setAttribute("data-dsh-phone-dock", "");
   state.stopPreview = installPreview(strip);
   const key = JSON.stringify([strip.closest("[data-sidebar-right-panel]").getAttribute("data-sidebar-right-session"), strip.getAttribute("data-dockkit-strip")]);
   const dock = phoneDocks.get(key) || {};
   phoneDocks.set(key, dock);
   dock.strip = strip;
   state.dock = dock;
   state.stopActions = installActions(strip, dock);
   if (dock.notice) strip.appendChild(dock.notice);
  }
  const infos = tabs.map(readTavernDockTabInfo);
  syncActions(strip, state.dock, infos);
  const titles = new Set(infos.map(info => info.title));
  for (const [i, tab] of tabs.entries()) {
   if (tab.getAttribute("data-dsh-tab-label") !== infos[i].title) tab.setAttribute("data-dsh-tab-label", infos[i].title);
  }
  const pane = strip.closest("[data-dockkit-pane]") || strip.parentElement;
  for (const card of pane.querySelectorAll(".dsh-tavern-start-card[data-start-label]")) {
   card.toggleAttribute("data-tab-open", titles.has(card.getAttribute("data-start-label")));
  }
  const active = infos.find(info => info.active)?.tab;
  if (active && state.active !== active && state.tabsEl.clientWidth) {
   // Only scroll the tab strip, never its ancestors or the underlying page.
   const viewport = state.tabsEl.getBoundingClientRect();
   const box = active.getBoundingClientRect();
   if (box.left < viewport.left) state.tabsEl.scrollLeft += box.left - viewport.left;
   else if (box.right > viewport.right) state.tabsEl.scrollLeft += box.right - viewport.right;
   state.active = active;
  }
 }
 function syncOneStrip(strip, allowAnimate) {
  const tabsEl = strip.querySelector("[data-dockkit-strip-tabs]");
  if (!tabsEl) return;
  let state = stripStates.get(strip);
  if (!state) {
   state = { tabsEl: null, onScroll: null, resizeObserver: null, sliding: null };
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
    state.resizeObserver = new view.ResizeObserver(() => { scheduleSync(false); });
    state.resizeObserver.observe(tabsEl);
    state.resizeObserver.observe(strip);
   }
   state.sliding = createDockSliding(strip, tabsEl);
  }
  const tabs = Array.from(tabsEl.querySelectorAll('[role="tab"]'));
  const mobile = isNarrow() && strip.closest("[data-sidebar-right-panel]");
  if (!mobile && state.stopPreview) clearPhoneDock(strip, state);
  if (mobile) syncPhoneDock(strip, state, tabs);
  syncTavernStripFade(tabsEl);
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
  // The host task tree is an independent two-axis scroll container. Only
  // reserve horizontal gestures when there is no horizontal content to pan.
  if (isNarrow()) {
   const openPanel = tavernFullscreenRightPanelEl(doc);
   for (const tree of openPanel?.querySelectorAll('[role="tree"]') || []) {
    if (!tree.querySelector("[data-tasks-row]")) continue;
    const width = tree.clientWidth;
    tree.toggleAttribute("data-dsh-swipe-tree", width > 0 && tree.scrollWidth <= width + 1);
   }
  }
  for (const [key, dock] of phoneDocks) {
   if (isNarrow() && connected.has(dock.strip)) continue;
   clearNotice(dock);
   phoneDocks.delete(key);
  }
 }
 function scheduleSync(allowAnimate) {
  if (disposed) return;
  if (allowAnimate) pendingAnimate = true;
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
   if (target.closest && target.closest(".dsh-dock-notice, [data-dsh-dock-action], [data-dsh-host-tab-indicator]")) continue;
   if (record.type === "childList") {
    const touched = [...(record.addedNodes || []), ...(record.removedNodes || [])];
    if (touched.length > 0 && touched.every(node => isIndicatorNode(node) || (node && node.nodeType === 1 && node.matches && node.matches(".dsh-dock-notice, [data-dsh-dock-action]")))) continue;
   }
   return false;
  }
  return records.length > 0;
 }
 // 流式正文在 [data-chat-flow] 里逐帧插入节点；整个 body 的 childList 观察
 // 都会回调到这里。只有右侧栏、底部面板、dock 标签条和本模块自己的标签 UI 变化才需要重算。
 const tabUiSelector = "[data-sidebar-right-session], [data-sidebar-right-panel], [data-dsh-bottom-panel], [data-dockkit-strip], [data-tasks-row], .dsh-tavern-start-card[data-start-label]";
 function affectsTabUi(records) {
  for (const strip of stripStates.keys()) if (!strip.isConnected) return true;
  for (const record of records) {
   const target = record.target;
   if (target.nodeType !== 1) continue;
   if (target.closest("[data-dockkit-strip]")) return true;
   if (record.type === "childList" && record.removedNodes?.length && target.closest('[role="tree"]')) return true;
   if (record.type === "attributes") {
    if (target.matches("[data-sidebar-right-panel], [data-dsh-bottom-panel]") ||
        record.attributeName === "data-sidebar-right-panel") return true;
    continue;
   }
   // A list expanding, a search result or a nested tab inside the panel
   // does not change DockKit. Only newly mounted strips/start cards matter.
   if (target.closest("[data-chat-flow], [data-conversation-scroll], .dt-directory")) continue;
   for (const node of record.addedNodes) {
    if (node.nodeType === 1 && (node.matches(tabUiSelector) ||
        (node.childElementCount && node.querySelector(tabUiSelector)))) return true;
   }
  }
  return false;
 }
 const observer = typeof view.MutationObserver === "function" && doc.body
  ? new view.MutationObserver(records => { if (!isOwnMutation(records) && affectsTabUi(records)) scheduleSync(true); })
  : null;
 observer?.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected", "data-sidebar-right-open", "data-sidebar-right-panel", "data-state"] });
 const onKeyDown = event => {
  if (event.key !== "Escape") return;
  for (const state of phoneDocks.values()) {
   if (state.mode !== "cancel" || !currentStrip(state.strip)) continue;
   event.preventDefault();
   event.stopPropagation();
   cancelStart(state);
   break;
  }
 };
 const onResize = () => scheduleSync(false);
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
  observer?.disconnect();
  for (const [strip, state] of [...stripStates.entries()]) cleanupStrip(strip, state);
  for (const dock of phoneDocks.values()) clearNotice(dock);
  phoneDocks.clear();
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
   const stopSwipe = installTavernPhonePanelSwipe({ view, doc: document, narrow, isOpen: isFullscreenOpen, collapse,
    closeLeft: ctx.layout?.toggleSidebar ? () => ctx.layout.toggleSidebar() : null });
   const stopTabStrip = installTavernPhoneTabStrip({ view, doc: document, narrow, panel });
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
