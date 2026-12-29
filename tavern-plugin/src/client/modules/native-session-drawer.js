// Read the mounted phone sidebar, including extension tabs and the current skin.
// Button handles are local to this document. Never accept a selector from Android.
const nativeSettingsPanel = '[data-shortcut-modal="settings"]';
const nativeManagePanel = ".dsh-tavern-history-manager";
const nativePrompt = "dialog.dsh-tavern-prompt[open]";
const nativePickerPanel = ".dsh-tavern-picker-overlay .dsh-tavern-card-picker";
const nativePanelWaitMs = 5000;
function nativeSidebarLayout(host, state, handles, actions, pins = new Set()) {
	const list = state.sideList?.current;
	const root = list?.closest(".dsh-tavern-sidebar");
	if (!root) return null;
	const one = selector => root.querySelector(selector);
	const text = element => element?.textContent?.trim() || "";
	const style = element => host.getComputedStyle(element || root);
	function button(node) {
		if (!node) return null;
		if (!handles.has(node)) handles.set(node, String(++handles.serial));
		const label = text(node);
		const id = handles.get(node) + ":" + label;
		const live = () => node.isConnected && !node.disabled && text(node) === label;
		actions.set(id, () => { if (live()) node.click(); });
		return { id, label, disabled: node.disabled, active: node.classList.contains("active") };
	}
	const modes = one(".dsh-tavern-mode-switch");
	const create = one(".dsh-tavern-side-new");
	const heading = one(".dsh-tavern-history-heading");
	if (!modes || !create || !heading) return null;
	const entries = [];
	const archived = new Set(state.archived?.map(row => row.sessionId));
	// Active card groups appear in order, followed by the optional archive.
	let groupIndex = 0;
	for (const node of list.querySelectorAll(".dsh-tavern-history-group-toggle, .dsh-tavern-side-row")) {
		if (node.classList.contains("dsh-tavern-history-group-toggle")) {
			const group = state.groups?.[groupIndex++];
			const remaining = group && pins.size ? group.items.filter(item => !pins.has(item.sessionId)) : group?.items;
			if (remaining?.length === 0) continue;
			const expanded = !!node.parentElement.querySelector(".dsh-tavern-history-group-items");
			const reminder = remaining && !expanded ? state.unreadGroupLabel?.(remaining) : "";
			entries.push({ group: button(node), name: text(node.querySelector(".dsh-tavern-history-group-name")),
				count: reminder || (remaining ? String(remaining.length) : text(node.querySelector(".dsh-tavern-history-group-count"))),
				unread: !!reminder, expanded });
		} else {
			const preview = node.querySelector(".dsh-tavern-side-row-preview");
			entries.push({ session: node.dataset.nativeSession, archived: archived.has(node.dataset.nativeSession), name: text(node.querySelector(".dsh-tavern-side-row-title")),
				preview: text(preview).slice(0, 300), expanded: !!preview?.classList.contains("expanded"),
				meta: Array.from(node.querySelectorAll(".dsh-tavern-side-row-meta span"), text).join("  "),
				expand: button(node.querySelector(".dsh-tavern-side-row-expand")), generating: node.classList.contains("is-generating") });
		}
	}
	// Canvas resolves CSS Color 4 and translucent theme colors into Android ARGB.
	const activeMode = modes.querySelector(".active");
	const modeIndicator = modes.dataset.sliding === "ready" ? modes.querySelector(".dsh-sliding-indicator") : null;
	const colors = { ink: style(root).color, muted: style(heading).color, accent: style(activeMode).color,
			track: style(modes).backgroundColor, tab: style(modeIndicator || activeMode).backgroundColor,
			border: style(create).borderTopColor, fill: style(create).backgroundColor,
			bg: style(one(".dsh-tavern-side-collapse")).backgroundColor,
			selected: style(list.querySelector(".dsh-tavern-side-row.active")).backgroundColor };
	const canvas = host.document.createElement("canvas");
	canvas.width = Object.keys(colors).length;
	canvas.height = 1;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	if (!ctx) return null;
	Object.values(colors).forEach((value, i) => {
		ctx.fillStyle = value;
		ctx.fillRect(i, 0, 1, 1);
	});
	const bytes = ctx.getImageData(0, 0, canvas.width, 1).data;
	Object.keys(colors).forEach((key, i) => {
		const [r, g, b, a] = bytes.subarray(i * 4, i * 4 + 4);
		if (a || key !== "bg" && key !== "selected") colors[key] = a << 24 | r << 16 | g << 8 | b;
		else delete colors[key];
	});
	return {
		colors,
		modes: Array.from(modes.querySelectorAll("button"), node => ({ ...button(node), mode: node.dataset.nativeMode })),
		collapse: text(one(".dsh-tavern-side-collapse")), create: button(create),
		heading: text(heading.querySelector("span")), manage: button(heading.querySelector("button")),
		entries, more: state.hasMoreHistory?.(), empty: entries.length ? "" : text(list),
		version: text(one(".dsh-tavern-update-identity-compact")),
		settings: button(host.document.querySelector('[data-slot="sidebar.settings"] button'))
	};
}

// A native drag changes only the pose of the already mounted DockKit pane.
// The host still owns its tabs, expansion state and browser history.
function installNativeRightDrawer(host, send, available) {
	const doc = host.document;
	const selector = '[data-sidebar-right-panel="fullscreen"]:not([hidden], [hidden] *)';
	const marker = "data-dsh-native-right";
	const current = () => doc.querySelector(selector);
	let serial = 0, route = null;
	function clear() {
		if (!route) return;
		host.clearTimeout(route.timeout);
		host.cancelAnimationFrame(route.frame);
		route.panel.removeAttribute(marker);
		route = null;
	}
	function failed() {
		send({ type: "rightFailed", request: route.request });
		clear();
	}
	function begin(closing, reduced, tap = false) {
		if (route || !available() || !tavernNativeRightPanel) return false;
		const panel = current();
		if (!panel || panel.hasAttribute("data-sidebar-right-open") !== closing ||
			!panel.dataset.sidebarRightSession || tavernNativeRightPanel.mounted.getSnapshot() !== panel.dataset.sidebarRightSession ||
			tavernNativeRightPanel.isExpanded() !== closing || panel.hasAttribute(marker)) return false;
		const request = ++serial;
		route = { request, panel, closing, service: tavernNativeRightPanel, session: panel.dataset.sidebarRightSession, frame: 0,
			timeout: host.setTimeout(failed, 4000) };
		send({ type: "rightStart", closing, reduced, tap, request });
		return true;
	}
	function valid() {
		return available() && route.service === tavernNativeRightPanel && route.service.mounted.getSnapshot() === route.session &&
			route.panel === current() && route.panel.dataset.sidebarRightSession === route.session;
	}
	function receive({ type, request, value }) {
		if (!route || request !== route.request) return;
		if (type === "rightAbort") return clear();
		if (!valid() || route.service.isExpanded() !== route.closing) return failed();
		const { panel, closing } = route;
		if (type === "rightStage") {
			// A swipe can beat the deferred warm-up after a session change.
			if (!closing) prepareNativeRightPanel(route.service, panel);
			panel.setAttribute(marker, closing ? "hide" : "show");
			send({ type: "rightStaged", request });
		} else if (type === "rightFinish") {
			// On reversal the snapshot covers the original pose again. Suppress
			// any second CSS slide while the host catches up with Android.
			if (!panel.hasAttribute(marker) || value === closing) panel.setAttribute(marker, value ? "show" : "hide");
			// Synthetic clicks share the swipe's 300ms accidental-tap guard.
			// Commit through the session service even for a very fast fling.
			if (route.service.isExpanded() !== value) {
				try { route.service.toggleExpanded(); } catch (_) { return failed(); }
				try { host.DshTavernNative?.haptic?.("threshold"); } catch (_) {}
			}
			const confirm = () => {
				if (route?.request !== request) return;
				if (!valid() || route.service.isExpanded() !== value) return failed();
				if (panel.hasAttribute("data-sidebar-right-open") !== value) {
					route.frame = host.requestAnimationFrame(confirm);
					return;
				}
				clear();
				send({ type: "rightDone", request });
			};
			route.frame = host.requestAnimationFrame(confirm);
		}
	}
	function tap(event) {
		if (!event.isTrusted || !event.target?.closest?.("[data-sidebar-right-expand]")) return;
		if (!host.matchMedia("(width < 768px) and (pointer: coarse)").matches ||
			host.getComputedStyle(event.target).direction === "rtl") return;
		const quiet = doc.documentElement.dataset.dshMotion === "reduced" || host.matchMedia("(prefers-reduced-motion: reduce)").matches;
		if (!begin(false, quiet, true)) return;
		event.preventDefault();
		event.stopImmediatePropagation();
	}
	host.__dshNativeRight = begin;
	doc.addEventListener("click", tap, true);
	host.dispatchEvent(new host.Event("dsh-native-right-ready"));
	return { receive, dispose() {
		clear();
		doc.removeEventListener("click", tap, true);
		if (host.__dshNativeRight === begin) delete host.__dshNativeRight;
	} };
}

// Only Android's main-frame MessagePort carries drawer commands. The mobile
// gesture layer can request an opening, never issue a session operation.
function connectTavernDrawer(host, port, model) {
	let disposed = false;
	let previous = "";
	let refresh = 0;
	let serial = 0;
	let pending = null;
	let activeSwitch = null;
	let pendingPublish = false;
	let storyHold = null;
	let restoration = null;
	let timer = 0;
	let frame = 0;
	let deadline = 0;
	let action = null;
	const handles = Object.assign(new WeakMap(), { serial: 0 });
	const actions = new Map();
	let layoutEnabled = false;
	let right = null;
	const pinKey = "dsh-tavern-native-pins";
	let pins = new Set();
	try {
		const saved = JSON.parse(host.localStorage.getItem(pinKey));
		if (Array.isArray(saved)) pins = new Set(saved.filter(id => typeof id === "string"));
	} catch (_) {}
	let panelFrame = 0;
	let direct = null;
	function endPanel(route, { restore = false, failed = false, terminal = false } = {}) {
		if (direct !== route) return;
		direct = null;
		host.cancelAnimationFrame(panelFrame);
		route.observer?.disconnect();
		if (route.dismiss) route.dismiss.current = null;
		route.controller?.abort();
		if (disposed) return;
		if (terminal) send({ type: "panelReady", request: route.request, terminal: true });
		else send({ type: failed ? "panelFailed" : "panelClosed", request: route.request, restore });
	}
	function dismissDialog(dialog) {
		dialog.dispatchEvent(new host.Event("cancel", { cancelable: true }));
	}
	function cancelPanel(route, failed = false) {
		if (route !== direct) return;
		endPanel(route, { failed });
		if (route.kind === "confirm") dismissDialog(route.node);
		else if (route.kind === "picker" || route.kind === "manage") model.current.closePanel(route.kind);
		else if (route.node?.isConnected || (route.kind === "settings" && host.document.querySelector(nativeSettingsPanel))) {
			host.document.activeElement?.dispatchEvent(new host.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
		}
	}
	function directPanel(message, state) {
		const { request, id } = message;
		if (direct || pending || action || !state.collapsed || state.busy || !state.manage) {
			send({ type: "panelFailed", request });
			return;
		}
		const route = direct = { request, dismiss: state.nativeDismiss, session: state.current };
		const show = kind => {
			if (route !== direct) return;
			route.kind = kind;
			route.dismiss.current = (closing, restore = true) => {
				if (closing === kind) endPanel(route, { restore });
			};
			const selector = kind === "settings" ? nativeSettingsPanel : kind === "manage" ? nativeManagePanel :
				kind === "picker" ? nativePickerPanel : '[role="dialog"]:not([data-shortcut-modal="sidebar"]), dialog[open]';
			if (kind === "plugin") route.previous = new Set(host.document.querySelectorAll(selector));
			waitForPanel(request, selector);
		};
		try {
			if (id === "settings") {
				show("settings");
				route.controller = new host.AbortController();
				if (openSettingsSection(undefined, route.controller.signal) === false) endPanel(route, { failed: true });
				else {
					// The native footer owns this tap; the host opens settings through untrusted clicks.
					try { host.DshTavernNative?.haptic?.("tap"); } catch (_) {}
				}
			} else if (id === "manage") {
				show("manage");
				state.manage();
			} else if (id === "create") {
				show(state.pluginMode ? "plugin" : "picker");
				state.create();
			} else if (/^(deleteArchived|delete|rescue):/.test(id)) {
				const split = id.indexOf(":");
				const result = confirmSession(state, id.slice(0, split), id.slice(split + 1));
				// Players can disable individual confirmations.
				route.node = host.document.querySelector(nativePrompt);
				if (!route.node) {
					// Without a confirmation dialog the operation itself must finish before handoff.
					action = message;
					const finishAction = ok => {
						action = null;
						endPanel(route, ok === false ? { failed: true } : { terminal: true });
					};
					Promise.resolve(result).then(finishAction, () => finishAction(false));
					return;
				}
				route.kind = "confirm";
				waitForPanel(request, nativePrompt);
				Promise.resolve(result).then(value => endPanel(route, { restore: value === false }), () => endPanel(route, { restore: true }));
			} else if (id.startsWith("mode:")) {
				// A mode with history keeps the native list open. Only an empty
				// mode asks for a picker or an extension's launcher.
				Promise.resolve(state.changeMode(id.slice(5), show)).catch(() => endPanel(route, { failed: true }));
				if (!route.kind) endPanel(route);
			} else endPanel(route, { failed: true });
		} catch (_) { cancelPanel(route, true); }
	}
	function panelVisible(route, panel) {
		route.node = panel;
		if (route.kind !== "settings" && route.kind !== "plugin") return;
		route.observer = new host.MutationObserver(() => {
			if (!panel.isConnected || panel.hidden || (panel.tagName === "DIALOG" && !panel.open)) {
				endPanel(route, { restore: route.session === model.current.current });
			}
		});
		route.observer.observe(host.document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "open"] });
	}
	function waitForPanel(request, selector) {
		host.cancelAnimationFrame(panelFrame);
		const until = host.performance.now() + nativePanelWaitMs;
		function check() {
			if (disposed) return;
			const route = direct?.request === request ? direct : null;
			const panel = route?.previous ? Array.from(host.document.querySelectorAll(selector)).find(node => !route.previous.has(node))
				: host.document.querySelector(selector);
			const style = panel && host.getComputedStyle(panel);
			const rect = panel?.getBoundingClientRect();
			if (rect?.width && rect.height && rect.left < host.innerWidth && rect.right > 0 &&
				rect.top < host.innerHeight && rect.bottom > 0 && !panel.closest("[hidden], [inert]") &&
				panel.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
				style.visibility === "visible" && Number(style.opacity) >= 0.9) {
				if (route) panelVisible(route, panel);
				send({ type: "panelReady", request });
			} else if (route?.kind === "plugin" && model.current.current !== route.session) {
				endPanel(route, { terminal: true });
			} else if (host.performance.now() < until) {
				panelFrame = host.requestAnimationFrame(check);
			} else if (route) {
				cancelPanel(route, true);
			}
		}
		panelFrame = host.requestAnimationFrame(check);
	}
	function covered(value) {
		if (!!host.__dshNativePageCovered === value) return;
		host.__dshNativePageCovered = value;
		host.dispatchEvent(new host.Event("dsh-native-page-visibility"));
	}
	const send = message => port.postMessage(JSON.stringify(message));
	function setStoryHold(request) {
		storyHold = request;
		host.__dshNativeStorySceneHold = request?.id || null;
		host.dispatchEvent?.(new host.Event("dsh-native-story-scene"));
	}
	function getTransitionCover() {
		return typeof tavernStoryTransitionCover !== "undefined" ? tavernStoryTransitionCover : host.__dshStoryTransitionCover;
	}
	function abortActiveSwitch() {
		if (!activeSwitch) return;
		activeSwitch.controller.abort();
		activeSwitch = null;
	}
	function coverVisible(request) {
		if (!request || !request.coverToken) return false;
		const cover = getTransitionCover();
		return Boolean(cover && typeof cover.isVisible === "function" && cover.isVisible(request.id, request.coverToken));
	}
	function startBackgroundSelect(request, row, deferFrame = false) {
		abortActiveSwitch();
		const controller = new host.AbortController();
		const switchTask = activeSwitch = { id: row.sessionId, request: request.request, controller, coverToken: request.coverToken };
		const run = () => {
			if (disposed || activeSwitch !== switchTask || controller.signal.aborted) return;
			Promise.resolve().then(() => {
				if (disposed || activeSwitch !== switchTask || controller.signal.aborted) return;
				return model.current.select(row, controller.signal);
			}).catch(async err => {
				if (disposed || activeSwitch !== switchTask || controller.signal.aborted) return;
				getTransitionCover()?.cancel?.(row.sessionId, request.coverToken);
				const latest = model.current;
				if (request.previous && request.previous !== row.sessionId && latest.current === row.sessionId) {
					const previousRow = latest.history.find(item => item.sessionId === request.previous);
					if (previousRow) {
						try { await latest.select(previousRow, controller.signal); } catch (_) {}
					}
				}
				try { latest.onError?.(err); } catch (_) {}
				publish();
			}).finally(() => {
				if (activeSwitch === switchTask) activeSwitch = null;
			});
		};
		if (deferFrame && typeof host.requestAnimationFrame === "function") {
			host.requestAnimationFrame(run);
		} else {
			run();
		}
	}
	function clearPending() {
		host.clearTimeout(timer);
		host.clearTimeout(deadline);
		host.cancelAnimationFrame(frame);
		pending = null;
		if (pendingPublish && !disposed) {
			pendingPublish = false;
			if (!refresh) refresh = host.setTimeout(() => { refresh = 0; publish(); }, 250);
		}
	}
	function stopRestoration() {
		if (!restoration) return;
		restoration.controller.abort();
		host.clearTimeout(restoration.timer);
		restoration = null;
	}
	function finish(request, ok) {
		if (disposed || pending !== request) return;
		if (!ok && request.coverToken) getTransitionCover()?.cancel?.(request.id, request.coverToken);
		clearPending();
		if (!ok) request.controller.abort();
		if (storyHold === request) setStoryHold(null);
		send({ type: ok ? "ready" : "failed", request: request.request });
	}
	function inViewport(node) {
		if (!node || !node.getClientRects().length || node.closest("[hidden], [inert], [aria-hidden=true]")) return false;
		// checkVisibility covers display:none, content-visibility, opacity and visibility
		// in Chromium/modern Android WebViews without walking ancestors via getComputedStyle.
		if (typeof node.checkVisibility === "function") {
			if (node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) === false) return false;
		} else {
			for (let el = node; el; el = el.parentElement) {
				const style = host.getComputedStyle(el);
				if (style.display === "none" || style.visibility !== "visible" || Number(style.opacity) === 0) return false;
			}
		}
		const rect = node.getBoundingClientRect();
		const viewport = host.visualViewport;
		const left = viewport?.offsetLeft || 0, top = viewport?.offsetTop || 0;
		return rect.width > 0 && rect.height > 0 &&
			rect.right > left && rect.bottom > top &&
			rect.left < left + (viewport?.width || host.innerWidth) &&
			rect.top < top + (viewport?.height || host.innerHeight);
	}
	function targetVisible(request) {
		if (model.current.current !== request.id) return false;
		const primary = [];
		const nodes = host.document.querySelectorAll("[data-conversation-session]");
		for (let i = 0; i < nodes.length; i++) {
			const node = nodes[i];
			// DSH 0.2.2-rc.5 marks embedded ConversationContent with the CSS
			// module's _embeddedBody class, not data-conversation-variant.
			if (node.closest('[data-conversation-variant="embedded"], [class*="_embeddedBody"], .embeddedBody')) continue;
			if (!inViewport(node)) continue;
			const visibleScrolls = [];
			const scrolls = node.querySelectorAll("[data-conversation-scroll]");
			for (let j = 0; j < scrolls.length; j++) {
				const scroll = scrolls[j];
				if (scroll.closest("[data-conversation-session]") === node && inViewport(scroll)) visibleScrolls.push(scroll);
			}
			if (visibleScrolls.length) primary.push({ node, scrolls: visibleScrolls });
		}
		// A retained or transitioning previous main is not a drawable target.
		if (primary.length !== 1 || primary[0].node.getAttribute("data-conversation-session") !== request.id ||
			primary[0].node.getAttribute("data-content-phase") === "settling") return false;
		if (!request.expectStory) return true;
		// A host scroll viewport can exist several frames before the story
		// portal. Require the mounted target's held original scene (or the
		// renderer's deliberate native/error fallback), never an empty shell.
		return primary[0].scrolls.some(scroll =>
			Array.from(scroll.querySelectorAll("[data-story-session], [data-story-fallback-session]")).some(scene =>
				scene.closest("[data-conversation-scroll]") === scroll &&
				(scene.getAttribute("data-story-fallback-session") === request.id ||
					scene.getAttribute("data-story-session") === request.id && scene.hasAttribute("data-story-held") && scene.getClientRects().length)));
	}
	function cancelSession(request, failed = false) {
		if (pending !== request) return;
		clearPending();
		request.controller.abort();
		if (storyHold === request) setStoryHold(null);
		if (failed) send({ type: "failed", request: request.request });
		stopRestoration();
		const previous = request.previous;
		if (!previous) return;
		const controller = new host.AbortController();
		const recovery = restoration = { request: request.request, controller };
		// Cancel can arrive after replaceMain. Restore the original main under
		// the still visible list. A newer selection aborts this recovery too.
		const state = model.current;
		const current = state.currentSession?.() ?? state.current;
		const row = state.history.find(item => item.sessionId === previous);
		Promise.resolve().then(() => {
			controller.signal.throwIfAborted();
			if (current === request.id && previous !== current && row) return state.select(row, controller.signal);
		}).then(() => {
			if (restoration !== recovery) return;
			let remaining = 132;
			const bounded = () => {
				if (restoration !== recovery) return;
				if (remaining-- === 0) return stopRestoration();
				if (targetVisible({ id: previous })) {
					stopRestoration();
					publish();
					send({ type: "cancelled", request: request.request, id: previous });
				} else recovery.timer = host.setTimeout(bounded, 60);
			};
			bounded();
		}, () => { if (restoration === recovery) stopRestoration(); });
	}
	function checkCoverVisible(request) {
		if (disposed || pending !== request) return;
		if (coverVisible(request)) {
			frame = host.requestAnimationFrame(() => {
				if (disposed || pending !== request) return;
				if (coverVisible(request)) {
					request.ready = true;
					send({ type: "ready", request: request.request });
				} else checkCoverVisible(request);
			});
		} else timer = host.setTimeout(() => checkCoverVisible(request), 16);
	}
	function checkVisible(request) {
		if (disposed || pending !== request) return;
		if (targetVisible(request)) {
			frame = host.requestAnimationFrame(() => {
				if (disposed || pending !== request) return;
				if (targetVisible(request)) {
					if (request.value !== "scene") finish(request, true);
					else {
						request.ready = true;
						send({ type: "ready", request: request.request });
					}
				} else checkVisible(request);
			});
		} else timer = host.setTimeout(() => checkVisible(request), 16);
	}
	function publish() {
		const state = model.current;
		actions.clear();
		const layout = layoutEnabled && nativeSidebarLayout(host, state, handles, actions, pins);
		const data = {
			type: "list", active: state.current, collapsed: state.collapsed, sceneHandoff: 2,
			rows: state.history.map(row => ({
				id: row.sessionId, title: String(state.title(row) || "").slice(0, 120),
				card: String(row.cardName || "").slice(0, 80), favorite: !!row.favorite,
				...(pins.has(row.sessionId) ? { pinned: true } : {}),
				...(state.play ? { editTitle: String(row.title || "").slice(0, 80) } : {})
			}))
		};
		if (pins.size) {
			const pinned = data.rows.filter(row => row.pinned);
			data.rows = pinned.concat(data.rows.filter(row => !row.pinned));
			// A pinned conversation stays reachable even with its card group closed.
			if (layout && pinned.length) {
				const activePins = new Set(pinned.map(row => row.id));
				const visible = new Map(layout.entries.map(entry => [entry.session, entry]));
				layout.entries = pinned.map(row => ({
					...visible.get(row.id), session: row.id, name: row.title, meta: row.card
				}))
					.concat(layout.entries.filter(entry => !activePins.has(entry.session)));
			}
		}
		// Pinned rows may have no DOM node. Use the complete status snapshot for both lists.
		if (layout && state.unread?.size) {
			layout.unread = {
				label: state.unreadLabel,
				items: Array.from(state.unread.values(), item => ({
					session: item.sessionId, name: state.unreadTitle(item).slice(0, 120), unreadCount: item.unreadCount
				}))
			};
			for (const entry of layout.entries) {
				if (state.unread.has(entry.session)) entry.badge = state.replyBadge;
			}
		}
		let snapshot = JSON.stringify(layout ? { ...data, layout } : data);
		// Keep very large histories below DrawerChannel's message limit.
		if (layout && snapshot.length > 2000000) {
			for (const entry of layout.entries) delete entry.preview;
			snapshot = JSON.stringify({ ...data, layout });
			if (snapshot.length > 2000000) snapshot = JSON.stringify(data);
		}
		if (snapshot !== previous) {
			previous = snapshot;
			port.postMessage(snapshot);
		}
	}
	function confirmSession(state, type, id) {
		const row = (type === "deleteArchived" ? state.archived : state.history)?.find(item => item.sessionId === id);
		if (!row) throw Error();
		if (type !== "rescue") return state.deleteConversation(row, state.title(row));
		if (!state.play) throw Error();
		return state.rescue(row);
	}
	async function perform(message) {
		const state = model.current;
		const request = message.request;
		if (pending || action || state.busy || !state.collapsed) {
			send({ type: "failed", request });
			return;
		}
		action = message;
		try {
			let outcome = "done";
			const row = state.history.find(item => item.sessionId === message.id);
			if (!row) throw Error();
			if (message.type === "pin") {
				if (typeof message.value !== "boolean") throw Error();
				const next = new Set(pins);
				if (message.value) next.add(row.sessionId);
				else next.delete(row.sessionId);
				host.localStorage.setItem(pinKey, JSON.stringify([...next]));
				pins = next;
				publish();
			} else if (message.type === "rename") {
				if (typeof message.value !== "string" || message.value.length > 80) throw Error();
				const title = message.value.trim();
				if (!title && !state.play) throw Error();
				if (message.before !== (state.play ? String(row.title || "") : String(state.title(row) || ""))) throw Error();
				if (message.before !== title) await state.rename(row, title);
			} else {
				if (typeof message.value !== "boolean") throw Error();
				if (!!row.favorite !== message.value) await state.favorite(row, message.value);
			}
			if (!disposed) send({ type: outcome, request });
		} catch (_) {
			if (!disposed) send({ type: "failed", request });
		} finally { action = null; }
	}
	function open(drag, reduced) {
		if (disposed || direct || !model.current.collapsed || model.current.busy || pending || action) return false;
		// A tap can precede the coalesced snapshot after closing the full sidebar.
		if (refresh) {
			host.clearTimeout(refresh);
			refresh = 0;
			publish();
		}
		send({ type: drag ? "drag" : "show", reduced });
		return true;
	}
	function dispose() {
		if (disposed) return;
		disposed = true;
		if (direct) endPanel(direct);
		right?.dispose();
		if (panelFrame) host.cancelAnimationFrame(panelFrame);
		covered(false);
		host.clearTimeout(refresh);
		pending?.controller.abort();
		abortActiveSwitch();
		if (pending?.coverToken) getTransitionCover()?.cancel?.(pending.id, pending.coverToken);
		clearPending();
		stopRestoration();
		if (storyHold) setStoryHold(null);
		if (host.__dshOpenNativeDrawer === open) delete host.__dshOpenNativeDrawer;
		send({ type: "detach" });
		port.onmessage = null;
		port.close();
	}
	port.onmessage = event => {
		let message;
		try { message = JSON.parse(event.data); } catch (_) { return; }
		if (disposed || !message) return;
		if (message.type === "off") return dispose();
		if (message.type === "attached") {
			if (message.value >= 4 && model.current.sideList) {
				layoutEnabled = true;
				publish();
			}
			host.__dshOpenNativeDrawer = open;
			if (message.value >= 5 && !right) {
				right = installNativeRightDrawer(host, send, () => !disposed && !direct && !pending && !action && model.current.collapsed);
			}
			return;
		}
		const state = model.current;
		if (message.type === "rightStage" || message.type === "rightFinish" || message.type === "rightAbort") {
			right?.receive(message);
			return;
		}
		if (message.type === "cancelSession") {
			if (pending?.request === message.request) {
				if (pending.coverToken) {
					const req = pending;
					clearPending();
					req.controller.abort();
					getTransitionCover()?.cancel?.(req.id, req.coverToken);
					publish();
					send({ type: "cancelled", request: req.request, id: req.previous });
				} else cancelSession(pending);
			}
			return;
		}
		if (message.type === "checkReveal") {
			// 新版交接协议三态答复：已可见 → revealReady；仍在等待 → revealHold
			// （原生收到后绝不收起侧栏，等可见性恢复后的 ready 或超时恢复流程）；
			// 切换失败由既有的 failed + cancelled 通道走恢复。
			if (pending?.request !== message.request) return;
			if (pending.ready) {
				const visible = pending.coverToken ? coverVisible(pending) : targetVisible(pending);
				if (visible) send({ type: "revealReady", request: message.request });
				else {
					pending.ready = false;
					send({ type: "revealHold", request: message.request });
					if (pending.coverToken) checkCoverVisible(pending);
					else checkVisible(pending);
				}
			} else {
				// 已在重新等待可见（上一轮 checkReveal 已重置 ready 并启动轮询），
				// 不重复挂轮询，只明确告知原生仍在等待。
				send({ type: "revealHold", request: message.request });
			}
			return;
		}
		if (message.type === "revealSession") {
			if (pending?.request === message.request && (pending.ready || pending.coverToken)) {
				const req = pending;
				clearPending();
				if (req.coverToken) {
					getTransitionCover()?.releaseHold?.(req.id, req.coverToken);
					startBackgroundSelect(req, req.row, true);
				}
			}
			if (storyHold?.request === message.request) setStoryHold(null);
			return;
		}
		if (message.type === "cancelPanel" || message.type === "panelBack") {
			if (direct && message.request === direct.request) {
				// With confirmation skipped there is no panel to dismiss. Keep the route for the result.
				if (action?.request === direct.request) return;
				const prompt = host.document.querySelector(nativePrompt);
				if (message.type === "cancelPanel") cancelPanel(direct);
				else if (prompt) dismissDialog(prompt);
				else if (direct.kind === "settings" || direct.kind === "plugin" || host.document.querySelector("dialog[open]")) {
					host.document.activeElement?.dispatchEvent(new host.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
				} else state.closePanel(direct.kind);
			}
			return;
		}
		if (message.type === "panel") {
			if (Number.isSafeInteger(message.request) && message.request > serial) {
				serial = message.request;
				directPanel(message, state);
			}
			return;
		}
		if (layoutEnabled && ["sidebar", "moreHistory"].includes(message.type)) {
			if (!state.collapsed || pending || action) return;
			if (message.type === "sidebar") actions.get(message.id)?.();
			else state.growHistoryWindow();
			return;
		}
		if (message.type === "covered" || message.type === "uncovered") {
			covered(message.type === "covered");
			return;
		}
		if (!Number.isSafeInteger(message.request) || message.request <= serial) return;
		serial = message.request;
		if (["pin", "rename", "favorite"].includes(message.type)) {
			void perform(message);
			return;
		}
		if (message.type !== "select") return;
		// Never overlap two host replaceMain operations. The native list
		// stays in view and blocks taps until the matching target is drawable.
		const row = state.history.find(item => item.sessionId === message.id);
		if (!row || pending || action || state.busy || !state.collapsed) {
			send({ type: "failed", request: serial });
			if (!pending && targetVisible({ id: state.current })) send({ type: "cancelled", request: serial, id: state.current });
			return;
		}
		stopRestoration();
		abortActiveSwitch();
		pending = message;
		message.controller = new host.AbortController();
		message.previous = state.currentSession?.() ?? state.current;
		message.row = row;
		const cover = message.value === "scene" ? getTransitionCover() : null;
		if (cover && typeof cover.begin === "function") {
			try { state.prefetch?.(row.sessionId); } catch (_) {}
			const kind = state.play === false ? "plain" : (state.play === true || !row.mode || row.mode !== "card" ? "story" : "plain");
			message.coverToken = cover.begin(row.sessionId, {
				held: true,
				kind,
				title: typeof state.title === "function" ? state.title(row) : "",
				cardPath: typeof state.resolveCardPath === "function" ? state.resolveCardPath(row) : (row.cardPath || ""),
			});
			deadline = host.setTimeout(() => {
				if (pending === message) {
					const req = message;
					clearPending();
					req.controller.abort();
					cover.cancel?.(req.id, req.coverToken);
					send({ type: "failed", request: req.request });
				}
			}, 8000);
			checkCoverVisible(message);
			return;
		}
		message.expectStory = message.value === "scene" && state.play === true;
		if (message.value === "scene") setStoryHold(message);
		deadline = host.setTimeout(() => {
			if (message.value === "scene") cancelSession(message, true);
			else finish(message, false);
		}, 8000);
		Promise.resolve().then(() => {
			if (!disposed && pending === message) return state.select(row, message.controller.signal);
		}).then(() => checkVisible(message), async () => {
			// An opening can fail after replaceMain. Restore only if the failed
			// target is still selected and the previous save is still available.
			if (disposed || pending !== message) return;
			if (message.value === "scene") return cancelSession(message, true);
			const latest = model.current;
			const previousRow = latest.history.find(item => item.sessionId === state.current);
			if (previousRow && state.current !== message.id && latest.current === message.id) {
				try { await latest.select(previousRow, message.controller.signal); } catch (_) { /* report failure below */ }
			}
			finish(message, false);
		});
	};
	publish();
	return {
		schedule() {
			if (disposed) return;
			if (pending) {
				pendingPublish = true;
				return;
			}
			if (refresh) return;
			refresh = host.setTimeout(() => { refresh = 0; publish(); }, 50);
		},
		dispose
	};
}

function useTavernNativeDrawer(state) {
	const model = React.useRef(state);
	const channel = React.useRef(null);
	// The host keeps wide=true throughout drawer mode, including off screen.
	// Read the shell marker synchronously for taps between React commits.
	const frame = React.useRef(null);
	React.useLayoutEffect(() => {
		model.current = {
			...state,
			get collapsed() {
				const shell = frame.current;
				return shell?.hasAttribute("data-sidebar-drawer")
					? shell.hasAttribute("data-sidebar-collapsed") : state.collapsed;
			}
		};
	});
	React.useEffect(() => {
		if (!window.DshTavernNative || window !== window.top) return;
		frame.current = window.document?.querySelector('[data-mobile-nav="frame"]')
			|| window.document?.querySelector("[data-shell-overlay]")?.parentElement;
		const observer = frame.current && new MutationObserver(() => channel.current?.schedule());
		const sidebar = model.current.sideList?.current?.closest(".dsh-tavern-sidebar");
		if (sidebar && observer) {
			observer.observe(sidebar, { childList: true, subtree: true, characterData: true, attributes: true,
				attributeFilter: ["class", "disabled", "aria-expanded", "data-native-session"] });
			observer.observe(window.document.documentElement, { attributes: true, attributeFilter: ["class", "data-ds-dark-theme"] });
		}
		observer?.observe(frame.current, { attributes: true, attributeFilter: ["data-sidebar-collapsed", "data-sidebar-drawer"] });
		function receive(event) {
			if (!event.isTrusted || event.source !== null || event.data !== "dsh-native-drawer-v1" || event.ports.length !== 1) return;
			channel.current?.dispose();
			channel.current = connectTavernDrawer(window, event.ports[0], model);
		}
		window.addEventListener("message", receive);
		return () => {
			observer?.disconnect();
			frame.current = null;
			window.removeEventListener("message", receive);
			channel.current?.dispose();
			channel.current = null;
		};
	}, []);
	React.useEffect(() => {
		channel.current?.schedule();
	}, [state.history, state.current, state.collapsed, state.play, state.unread]);
}
