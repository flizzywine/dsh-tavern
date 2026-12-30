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
  return function () {
    observer.disconnect();
    for (const release of roots.values()) release();
    roots.clear();
  };
}
