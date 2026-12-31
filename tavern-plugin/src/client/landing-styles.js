// The native conversation root survives hero -> active transitions. Derive the
// landing marker at those boundaries, not with a descendant :has() on every
// message element whenever the composer changes.
function installTavernLandingStyles(doc) {
  const Observer = doc.defaultView && doc.defaultView.MutationObserver;
  if (!Observer || !doc.body) return function () {};
  const roots = new Map();
  // Current hosts mount the conversation at main.conversation; older ones used conversation.
  const slotSelector = '[data-slot="main.conversation"], [data-slot="conversation"]';
  function watch(root) {
    let presetRow = null;
    let landingDrawerOpened = false;
    let pendingTimer = 0;
    const view = doc.defaultView;
    function clearPendingTimer() {
      if (pendingTimer && view) {
        view.clearTimeout(pendingTimer);
        pendingTimer = 0;
      }
    }
    function tryOpenMobileLandingDrawer(attemptsLeft) {
      pendingTimer = 0;
      if (!root.isConnected || !root.classList.contains('dsh-tavern-landing')) return;
      if (doc.body.classList.contains('dsh-tavern-sessions-pending')) {
        if (attemptsLeft > 0 && view) {
          pendingTimer = view.setTimeout(() => tryOpenMobileLandingDrawer(attemptsLeft - 1), 120);
        }
        return;
      }
      if (landingDrawerOpened) return;
      if (doc.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const frame = doc.querySelector('[data-slot="root"] > [class*="_frame"][data-sidebar-drawer][data-sidebar-collapsed]');
      const opener = frame && frame.querySelector('[data-sidebar-opener]');
      if (opener && typeof opener.click === 'function') {
        landingDrawerOpened = true;
        opener.click();
      }
    }
    function sync() {
      const hero = root.getAttribute('data-phase') === 'hero';
      const nextRow = hero ? root.querySelector('[data-slot="conversation.hero.agentPreset"]')?.parentElement : null;
      if (presetRow !== nextRow) {
        if (presetRow) presetRow.classList.remove('dsh-tavern-hero-preset-row');
        presetRow = nextRow;
        if (presetRow) presetRow.classList.add('dsh-tavern-hero-preset-row');
      }
      const hasHeader = Array.from(root.children).some(child => child.getAttribute('data-slot') === 'conversation.session.header');
      const landing = hero && !hasHeader && Boolean(root.querySelector('[data-composer-seat]'));
      root.classList.toggle('dsh-tavern-landing', landing);
      if (landing) {
        if (!landingDrawerOpened && !pendingTimer && view) {
          pendingTimer = view.setTimeout(() => tryOpenMobileLandingDrawer(25), 50);
        }
      } else {
        landingDrawerOpened = false;
        clearPendingTimer();
      }
    }
    const observer = new Observer(records => {
      // Active-message streaming and input edits never rescan the history.
      if (root.getAttribute('data-phase') === 'hero' || records.some(record => record.target === root)) sync();
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-phase'] });
    sync();
    return function () {
      clearPendingTimer();
      observer.disconnect();
      root.classList.remove('dsh-tavern-landing');
      if (presetRow) presetRow.classList.remove('dsh-tavern-hero-preset-row');
    };
  }
  function discover() {
    for (const [root, release] of roots) if (!root.isConnected) { release(); roots.delete(root); }
    for (const slot of doc.querySelectorAll(slotSelector)) {
      for (const root of slot.children) {
        if (root.hasAttribute('data-phase') && !roots.has(root)) roots.set(root, watch(root));
      }
    }
  }
  const observer = new Observer(records => {
    if (Array.from(roots.keys()).some(root => !root.isConnected) || records.some(record =>
      !Array.from(roots.keys()).some(root => root.contains(record.target)) && Array.from(record.addedNodes).some(node =>
        node.nodeType === 1 && (node.matches(slotSelector) || node.querySelector(slotSelector) || node.parentElement?.matches(slotSelector))))) discover();
  });
  observer.observe(doc.body, { childList: true, subtree: true });
  discover();

  // Mobile reading polish: compositor-only overlay view tabs toggle with hysteresis
  // and bounce cooldown. Scopes attribute mutation to <header> alone (never <html>/<body>)
  // so scrolling stays 120fps with zero full-document style recalculation or layout shift.
  const win = doc.defaultView;
  let lastScrollEl = null;
  let lastScrollTop = 0;
  let scrollAccum = 0;
  let tabsFolded = false;
  let lastFlipAt = 0;
  let scrollRaf = 0;
  let cachedHeader = null;
  function getHeader(scrollEl) {
    if (cachedHeader && cachedHeader.isConnected) return cachedHeader;
    const phase = scrollEl && scrollEl.closest ? scrollEl.closest('[data-phase]') : null;
    cachedHeader = (phase && phase.querySelector('header')) || doc.querySelector('[data-phase] > header, [data-slot="conversation.header"] > header');
    return cachedHeader;
  }
  function setTabsFolded(next, scrollEl) {
    if (next === tabsFolded) return;
    tabsFolded = next;
    lastFlipAt = Date.now();
    const header = getHeader(scrollEl);
    if (!header) return;
    if (next) header.setAttribute('data-tabs-folded', '1');
    else header.removeAttribute('data-tabs-folded');
  }
  function handleScrollTarget(el) {
    if (!win || win.innerWidth > 767) {
      if (tabsFolded) setTabsFolded(false, el);
      return;
    }
    const top = Math.max(0, el.scrollTop || 0);
    if (el !== lastScrollEl) {
      lastScrollEl = el;
      lastScrollTop = top;
      scrollAccum = 0;
      cachedHeader = null;
      setTabsFolded(false, el);
      return;
    }
    const delta = top - lastScrollTop;
    lastScrollTop = top;
    if (top <= 24) {
      scrollAccum = 0;
      setTabsFolded(false, el);
      return;
    }
    // Ignore bottom overscroll bounce
    if (el.scrollHeight - el.clientHeight - top <= 8 && delta < 0) return;
    if ((delta > 0 && scrollAccum < 0) || (delta < 0 && scrollAccum > 0)) scrollAccum = 0;
    scrollAccum += delta;
    if (Date.now() - lastFlipAt < 260) return;
    if (!tabsFolded && scrollAccum > 48 && top > 80) {
      scrollAccum = 0;
      setTabsFolded(true, el);
    } else if (tabsFolded && scrollAccum < -28) {
      scrollAccum = 0;
      setTabsFolded(false, el);
    }
  }
  function onScrollCapture(event) {
    const target = event && event.target;
    if (!target || target.nodeType !== 1 || !target.hasAttribute('data-conversation-scroll')) return;
    if (scrollRaf || !win) return;
    scrollRaf = win.requestAnimationFrame(() => {
      scrollRaf = 0;
      handleScrollTarget(target);
    });
  }
  doc.addEventListener('scroll', onScrollCapture, { capture: true, passive: true });

  // Unified native touch haptic feedback on Android APK WebView.
  let lastHapticAt = 0;
  function onTouchPointerDown(event) {
    if (!event || event.pointerType !== 'touch' || event.isPrimary === false) return;
    const bridge = win && win.DshTavernNative;
    if (!bridge || typeof bridge.haptic !== 'function') return;
    const target = event.target && event.target.nodeType === 1 ? event.target : null;
    if (!target) return;
    const hit = target.closest('button:not(:disabled), [role="tab"], [role="switch"], [role="menuitem"], [data-list-item], .dsh-tavern-start-card');
    if (!hit) return;
    const now = Date.now();
    if (now - lastHapticAt < 45) return;
    lastHapticAt = now;
    try {
      const kind = hit.getAttribute('role') === 'switch' ? 'toggle' : 'tap';
      bridge.haptic(kind);
    } catch (_) {}
  }
  doc.addEventListener('pointerdown', onTouchPointerDown, { capture: true, passive: true });

  // Prevent host drawer auto-focus, modal-dialog attributes (`aria-modal`/`role`),
  // and bulk `inert` toggling on mobile touch screens from forcing full-document
  // style + layout + AXTree recalculation on Frame 1 of drawer slides.
  // Cache the media query result — never read win.innerWidth or call matchMedia()
  // synchronously inside setAttribute/removeAttribute (which forces UpdateLayoutTree
  // layout thrashing during React commits!).
  const htmlProto = win && win.HTMLElement && win.HTMLElement.prototype;
  const elProto = win && win.Element && win.Element.prototype;
  const touchMobileMql = win && win.matchMedia ? win.matchMedia('(max-width: 767px) and (pointer: coarse)') : null;
  const narrowMql = win && win.matchMedia ? win.matchMedia('(max-width: 767px)') : null;
  let touchMobileCached = Boolean(touchMobileMql && touchMobileMql.matches);
  let narrowCached = Boolean(narrowMql && narrowMql.matches);
  const onTouchMobileChange = (e) => { touchMobileCached = Boolean(e && e.matches); };
  const onNarrowChange = (e) => { narrowCached = Boolean(e && e.matches); };
  if (touchMobileMql && typeof touchMobileMql.addEventListener === 'function') {
    touchMobileMql.addEventListener('change', onTouchMobileChange);
  }
  if (narrowMql && typeof narrowMql.addEventListener === 'function') {
    narrowMql.addEventListener('change', onNarrowChange);
  }
  const isDrawerFrameCol = (el) => Boolean(
    el && el.nodeType === 1 && el.parentElement &&
    el.parentElement.hasAttribute && el.parentElement.hasAttribute('data-sidebar-drawer')
  );
  const isDrawerSidebarRoot = (el) => Boolean(
    el && el.nodeType === 1 && el.parentElement &&
    el.parentElement.getAttribute && el.parentElement.getAttribute('data-slot') === 'sidebar' &&
    el.closest && el.closest('[data-sidebar-drawer] > [class*="_sidebarCol"]')
  );
  const origFocus = htmlProto && typeof htmlProto.focus === 'function' ? htmlProto.focus : null;
  const patchedFocus = origFocus ? function tavernMobileDrawerFocusGuard(options) {
    if (
      narrowCached &&
      this &&
      this.nodeType === 1 &&
      this.hasAttribute('data-dsh-automatic-focus') &&
      this.closest &&
      this.closest('[data-sidebar-drawer] > [class*="_sidebarCol"], [data-sidebar-drawer] > [class*="_leadingSeat"]')
    ) {
      return;
    }
    return origFocus.call(this, options);
  } : null;
  if (patchedFocus && htmlProto) {
    try { htmlProto.focus = patchedFocus; } catch (_) {}
  }

  const origSetAttr = elProto && typeof elProto.setAttribute === 'function' ? elProto.setAttribute : null;
  const origRemoveAttr = elProto && typeof elProto.removeAttribute === 'function' ? elProto.removeAttribute : null;
  const inertDesc = htmlProto ? Object.getOwnPropertyDescriptor(htmlProto, 'inert') : null;
  const patchedSetAttr = origSetAttr ? function tavernMobileInertSetAttr(name, value) {
    if (this === doc.documentElement && this.getAttribute(name) === String(value)) return;
    if (touchMobileCached && (name === 'inert' || name === 'aria-modal' || (name === 'role' && value === 'dialog'))) {
      if (name === 'inert' && isDrawerFrameCol(this)) return;
      if ((name === 'aria-modal' || name === 'role') && isDrawerSidebarRoot(this)) return;
    }
    return origSetAttr.call(this, name, value);
  } : null;
  const patchedRemoveAttr = origRemoveAttr ? function tavernMobileInertRemoveAttr(name) {
    if (touchMobileCached && (name === 'inert' || name === 'aria-modal' || name === 'role')) {
      if (name === 'inert' && isDrawerFrameCol(this) && !this.hasAttribute('inert')) return;
      if ((name === 'aria-modal' || name === 'role') && isDrawerSidebarRoot(this) && !this.hasAttribute(name)) return;
    }
    return origRemoveAttr.call(this, name);
  } : null;
  if (patchedSetAttr && elProto) {
    try { elProto.setAttribute = patchedSetAttr; } catch (_) {}
  }
  if (patchedRemoveAttr && elProto) {
    try { elProto.removeAttribute = patchedRemoveAttr; } catch (_) {}
  }
  if (inertDesc && inertDesc.configurable && typeof inertDesc.set === 'function' && htmlProto) {
    try {
      Object.defineProperty(htmlProto, 'inert', {
        configurable: true,
        enumerable: inertDesc.enumerable,
        get: inertDesc.get,
        set: function tavernMobileInertSetter(v) {
          if (touchMobileCached && isDrawerFrameCol(this)) return;
          return inertDesc.set.call(this, v);
        }
      });
    } catch (_) {}
  }
  if (touchMobileCached) {
    for (const col of doc.querySelectorAll('[data-slot="root"] > [class*="_frame"][data-sidebar-drawer] > [inert]')) {
      if (origRemoveAttr) origRemoveAttr.call(col, 'inert');
    }
    for (const root of doc.querySelectorAll('[data-sidebar-drawer] > [class*="_sidebarCol"] [data-slot="sidebar"] > [aria-modal], [data-sidebar-drawer] > [class*="_sidebarCol"] [data-slot="sidebar"] > [role="dialog"]')) {
      if (origRemoveAttr) {
        origRemoveAttr.call(root, 'aria-modal');
        if (root.getAttribute('role') === 'dialog') origRemoveAttr.call(root, 'role');
      }
    }
  }

  // Prune dead cross-platform host :has([data-sidebar-collapsed]) rules on non-matching
  // platforms (e.g. html[data-windows-titlebar]:has([data-sidebar-collapsed="true"]) on
  // Android/macOS) that otherwise force a ~50ms full-document style recalculation on
  // every mobile drawer toggle even when the platform attribute is absent.
  function pruneDeadPlatformCollapsedRules() {
    const htmlEl = doc.documentElement;
    if (!htmlEl || !doc.styleSheets) return;
    const isWinTitlebar = htmlEl.hasAttribute('data-windows-titlebar');
    const isDarwin = htmlEl.getAttribute('data-platform') === 'darwin';
    if (isWinTitlebar && isDarwin) return;
    for (const sheet of Array.from(doc.styleSheets)) {
      let rules;
      try { rules = sheet.cssRules; } catch (_) { continue; }
      if (!rules) continue;
      for (let i = rules.length - 1; i >= 0; i--) {
        const sel = rules[i] && rules[i].selectorText;
        if (!sel || !sel.includes('data-sidebar-collapsed')) continue;
        if ((!isWinTitlebar && sel.includes('data-windows-titlebar') && sel.includes(':has(')) ||
            (!isDarwin && sel.includes('[data-platform="darwin"]'))) {
          try { sheet.deleteRule(i); } catch (_) {}
        }
      }
    }
  }
  pruneDeadPlatformCollapsedRules();
  const pruneTimer = win ? win.setTimeout(pruneDeadPlatformCollapsedRules, 800) : 0;

  return function () {
    if (pruneTimer && win) win.clearTimeout(pruneTimer);
    if (touchMobileMql && typeof touchMobileMql.removeEventListener === 'function') {
      touchMobileMql.removeEventListener('change', onTouchMobileChange);
    }
    if (narrowMql && typeof narrowMql.removeEventListener === 'function') {
      narrowMql.removeEventListener('change', onNarrowChange);
    }
    if (patchedFocus && htmlProto && htmlProto.focus === patchedFocus) {
      try { htmlProto.focus = origFocus; } catch (_) {}
    }
    if (patchedSetAttr && elProto && elProto.setAttribute === patchedSetAttr) {
      try { elProto.setAttribute = origSetAttr; } catch (_) {}
    }
    if (patchedRemoveAttr && elProto && elProto.removeAttribute === patchedRemoveAttr) {
      try { elProto.removeAttribute = origRemoveAttr; } catch (_) {}
    }
    if (inertDesc && inertDesc.configurable && htmlProto) {
      try { Object.defineProperty(htmlProto, 'inert', inertDesc); } catch (_) {}
    }
    doc.removeEventListener('scroll', onScrollCapture, true);
    doc.removeEventListener('pointerdown', onTouchPointerDown, true);
    if (scrollRaf && win) { win.cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
    if (cachedHeader && cachedHeader.isConnected) cachedHeader.removeAttribute('data-tabs-folded');
    cachedHeader = null;
    observer.disconnect();
    for (const release of roots.values()) release();
    roots.clear();
  };
}
