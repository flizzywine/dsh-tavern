// Read the mounted phone sidebar, including extension tabs and the current skin.
// Button handles are local to this document. Never accept a selector from Android.
const nativeRowMenu = ".dsh-tavern-side-row-menu";
const nativeFullSidebar = ".dsh-tavern-sidebar:not(.collapsed)";
const nativeSettingsPanel = '[data-shortcut-modal="settings"]';
const nativeManagePanel = ".dsh-tavern-history-manager";
const nativePrompt = "dialog.dsh-tavern-prompt[open]";
const nativePickerPanel = ".dsh-tavern-picker-overlay .dsh-tavern-card-picker";
function nativeSidebarLayout(host, state, handles, actions, pins = new Set()) {
	const list = state.sideList?.current;
	const root = list?.closest(".dsh-tavern-sidebar");
	if (!root) return null;
	const one = selector => root.querySelector(selector);
	const text = element => element?.textContent?.trim() || "";
	const style = element => host.getComputedStyle(element || root);
	function button(node, panel = null) {
		if (!node) return null;
		if (!handles.has(node)) handles.set(node, String(++handles.serial));
		const label = text(node);
		const id = handles.get(node) + ":" + label;
		const live = () => node.isConnected && !node.disabled && text(node) === label;
		actions.set(id, request => {
			if (!live()) return;
			if (panel === nativeSettingsPanel) {
				// The account launcher opens a menu first, even with the drawer collapsed.
				openSettingsSection();
				return { selector: panel };
			}
			if (panel === nativeManagePanel && state.manage) {
				state.manage();
				return { selector: panel };
			}
			if (panel) state.full();
			if (request && panel === nativeRowMenu) {
				// The portalled menu measures its anchor once. Opening it offscreen
				// clamps it to the opposite edge even after the drawer arrives.
				return { selector: panel, expand: true, afterExpand: () => {
					if (live()) node.click();
				} };
			}
			node.click();
			return { selector: panel, expand: !!panel };
		});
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
			const remaining = group && pins.size ? group.items.filter(item => !pins.has(item.sessionId)).length : null;
			if (remaining === 0) continue;
			entries.push({ group: button(node), name: text(node.querySelector(".dsh-tavern-history-group-name")),
				count: remaining == null ? text(node.querySelector(".dsh-tavern-history-group-count")) : String(remaining), expanded: !!node.parentElement.querySelector(".dsh-tavern-history-group-items") });
		} else {
			const preview = node.querySelector(".dsh-tavern-side-row-preview");
			entries.push({ session: node.dataset.nativeSession, archived: archived.has(node.dataset.nativeSession), name: text(node.querySelector(".dsh-tavern-side-row-title")),
				preview: text(preview).slice(0, 300), expanded: !!preview?.classList.contains("expanded"),
				meta: Array.from(node.querySelectorAll(".dsh-tavern-side-row-meta span"), text).join("  "),
				menu: button(node.querySelector(".dsh-tavern-side-row-more"), nativeRowMenu),
				expand: button(node.querySelector(".dsh-tavern-side-row-expand")), generating: node.classList.contains("is-generating") });
		}
	}
	// Canvas resolves CSS Color 4 and translucent theme colors into Android ARGB.
	const colors = { ink: style(root).color, muted: style(heading).color, accent: style(modes.querySelector(".active")).color,
			track: style(modes).backgroundColor, tab: style(modes.querySelector(".active")).backgroundColor,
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
		collapse: text(one(".dsh-tavern-side-collapse")), create: button(create, nativePickerPanel),
		heading: text(heading.querySelector("span")), manage: button(heading.querySelector("button"), nativeManagePanel),
		entries, more: state.hasMoreHistory?.(), empty: entries.length ? "" : text(list),
		version: text(one(".dsh-tavern-update-identity-compact")),
		settings: button(host.document.querySelector('[data-slot="sidebar.settings"] button'), nativeSettingsPanel)
	};
}

// Only Android's main-frame MessagePort carries drawer commands. The mobile
// gesture layer can request an opening, never issue a session operation.
function connectTavernDrawer(host, port, model) {
	let disposed = false;
	let previous = "";
	let refresh = 0;
	let serial = 0;
	let pending = null;
	let timer = 0;
	let frame = 0;
	let deadline = 0;
	let action = null;
	let libraryRequest = 0;
	const cards = new Map();
	const handles = Object.assign(new WeakMap(), { serial: 0 });
	const actions = new Map();
	let layoutEnabled = false;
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
				if (!route.node) return endPanel(route, { terminal: true });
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
	function waitForPanel(request, selector, type = "panelReady", expand = false, afterExpand = null) {
		host.cancelAnimationFrame(panelFrame);
		const until = host.performance.now() + 1800;
		// The phone sidebar slides in over 240ms. Revealing the native sheet before
		// it lands shows the conversation for the rest of the transition.
		function drawerSettled() {
			const drawer = host.document.querySelector?.("[data-sidebar-drawer]");
			if (!drawer || typeof drawer.hasAttribute !== "function") return true;
			if (drawer.hasAttribute("data-sidebar-collapsed")) return false;
			const column = drawer.querySelector?.('[class*="_sidebarCol"]');
			return !column || column.getBoundingClientRect().left >= -1;
		}
		function check() {
			if (disposed) return;
			if (expand && !drawerSettled()) {
				if (host.performance.now() < until) panelFrame = host.requestAnimationFrame(check);
				return;
			}
			if (afterExpand) {
				if (host.performance.now() >= until) return;
				afterExpand();
				afterExpand = null;
				panelFrame = host.requestAnimationFrame(check);
				return;
			}
			const route = direct?.request === request ? direct : null;
			const panel = route?.previous ? Array.from(host.document.querySelectorAll(selector)).find(node => !route.previous.has(node))
				: host.document.querySelector(selector);
			const style = panel && host.getComputedStyle(panel);
			const rect = panel?.getBoundingClientRect();
			if ((selector !== nativeFullSidebar || !model.current.collapsed) &&
				rect?.width && rect.height && rect.left < host.innerWidth && rect.right > 0 &&
				rect.top < host.innerHeight && rect.bottom > 0 && !panel.closest("[hidden], [inert]") &&
				panel.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false &&
				style.visibility === "visible" && Number(style.opacity) >= 0.9) {
				if (route) panelVisible(route, panel);
				send({ type, request });
			} else if (route?.kind === "plugin" && model.current.current !== route.session) {
				endPanel(route, { terminal: true });
			} else if (host.performance.now() < until) {
				panelFrame = host.requestAnimationFrame(check);
			} else if (route) {
				cancelPanel(route, true);
			} else if (type === "done") {
				send({ type: "failed", request });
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
	let catalog = null;
	async function loadModels(request, sessionId) {
		const entry = catalog = { request, sessionId, rows: new Map() };
		try {
			const directory = model.current.models(sessionId);
			const state = await directory.load();
			if (disposed || catalog !== entry) return;
			if (sessionId !== model.current.current || !model.current.collapsed || state.status !== "ready") throw Error();
			entry.directory = directory;
			entry.before = state.current && { ...state.current };
			const items = [];
			for (const group of state.groups) {
				for (const option of group.models) {
					const id = request + "-" + items.length;
					const selected = state.current?.provider === group.id && state.current.model === option.id;
					entry.rows.set(id, { provider: group.id, model: option.id });
					items.push({ id, title: String(option.name || option.id).slice(0, 120),
						card: String(group.name || group.id).slice(0, 100), selected });
				}
			}
			send({ type: "models", request, items, partial: !!state.failures?.length });
		} catch (_) {
			if (!disposed && catalog === entry) send({ type: "failed", request });
		}
	}
	async function chooseModel(id) {
		const entry = catalog;
		const row = entry?.rows.get(id);
		if (!row || entry.sessionId !== model.current.current ||
			entry.directory !== model.current.models(entry.sessionId)) throw Error();
		const state = entry.directory.store.getSnapshot();
		const option = state.groups.find(g => g.id === row.provider)?.models.find(m => m.id === row.model);
		if (!option || state.status !== "ready" || state.current?.provider !== entry.before?.provider ||
			state.current?.model !== entry.before?.model || state.current?.reasoningEffort !== entry.before?.reasoningEffort) throw Error();
		if (row.provider === state.current?.provider && row.model === state.current.model) return;
		const effort = option.reasoning?.defaultEffort;
		const result = await entry.directory.select(effort === undefined ? row : { ...row, reasoningEffort: effort });
		if (!result?.ok) throw Error();
	}
	function clearPending() {
		host.clearTimeout(timer);
		host.clearTimeout(deadline);
		host.cancelAnimationFrame(frame);
		pending = null;
	}
	function finish(request, ok) {
		if (disposed || pending !== request) return;
		clearPending();
		send({ type: ok ? "ready" : "failed", request: request.request });
	}
	function checkVisible(request) {
		if (disposed || pending !== request) return;
		const visible = model.current.current === request.id && Array.from(
			host.document.querySelectorAll("[data-conversation-session]")
		).some(node => node.getAttribute("data-conversation-session") === request.id &&
			!node.closest("[hidden], [inert]") && node.getClientRects().length);
		if (visible) frame = host.requestAnimationFrame(() => finish(request, model.current.current === request.id));
		else timer = host.setTimeout(() => checkVisible(request), 60);
	}
	function publish() {
		const state = model.current;
		actions.clear();
		const layout = layoutEnabled && nativeSidebarLayout(host, state, handles, actions, pins);
		const data = {
			type: "list", active: state.current, collapsed: state.collapsed,
			navigation: state.manage ? 5 : 4, panelReady: true, models: !!state.models, play: !!state.play, library: !!state.library,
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
	// Only an opaque, request-scoped key crosses back from Android. Paths,
	// raw card data and scripts stay inside the web app.
	async function loadCards(request) {
		libraryRequest = request;
		cards.clear();
		try {
			const list = await model.current.library();
			if (disposed || libraryRequest !== request) return;
			if (!model.current.library || !model.current.collapsed) throw Error();
			const saves = new Map();
			for (const row of model.current.history) {
				if (!row.cardPath) continue;
				if (!saves.has(row.cardPath)) saves.set(row.cardPath, []);
				saves.get(row.cardPath).push(row.sessionId);
			}
			const items = list.map((card, i) => {
				const id = request + "-" + i;
				if (!card.readError) cards.set(id, card);
				return {
					id, title: String(card.displayName || card.name || "").slice(0, 120),
					card: (Array.isArray(card.tags) ? card.tags : []).join(" · ").slice(0, 180),
					favorite: !!card.starred, broken: !!card.readError,
					script: String(card.script?.title || "").slice(0, 80),
					form: !!card.hasOpeningForm, played: Number(card.lastPlayedAt) || 0, saves: saves.get(card.path) || []
				};
			});
			// Bound individual messages and avoid parsing a whole library in one Android callback.
			for (let i = 0; i < items.length; i += 100) {
				send({ type: "cards", request, items: items.slice(i, i + 100) });
			}
			send({ type: "cardsEnd", request });
		} catch (_) {
			if (!disposed && libraryRequest === request) send({ type: "failed", request });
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
			if (message.type === "chooseModel") {
				await chooseModel(message.id);
			} else if (message.type === "startCard") {
				const card = cards.get(message.id);
				if (!state.library || !card) throw Error();
				cards.clear();
				state.startCard(card);
			} else if (message.type === "rescue" || message.type === "delete" || message.type === "deleteArchived") {
				confirmSession(state, message.type, message.id);
				if (host.document.querySelector?.(nativePrompt)) {
					waitForPanel(request, nativePrompt, "done");
					return;
				}
			} else {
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
		if (panelFrame) host.cancelAnimationFrame(panelFrame);
		catalog = null;
		covered(false);
		cards.clear();
		host.clearTimeout(refresh);
		clearPending();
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
			return;
		}
		const state = model.current;
		if (message.type === "cancelPanel" || message.type === "panelBack") {
			if (direct && message.request === direct.request) {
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
			if (message.type === "sidebar") {
				const target = actions.get(message.id)?.(message.request);
				if (message.request && target?.selector) {
					waitForPanel(message.request, target.selector,
						target.selector === nativeSettingsPanel ? "settingsReady" : "panelReady", target.expand, target.afterExpand);
				}
			}
			if (message.type === "moreHistory") state.growHistoryWindow();
			return;
		}
		if (message.type === "covered" || message.type === "uncovered") {
			covered(message.type === "covered");
			return;
		}
		if (message.type === "releaseModels") {
			catalog = null;
			return;
		}
		if (message.type === "releaseCards") {
			libraryRequest = 0;
			cards.clear();
			return;
		}
		if (message.type === "full" || message.type === "create") {
			if (state.collapsed && !pending && !action) {
				if (message.type === "full") state.full();
				else if (!state.busy) state.create();
				else return;
				if (message.request) {
					const picker = message.type === "create" && !state.pluginMode;
					waitForPanel(message.request, picker ? nativePickerPanel : nativeFullSidebar, "panelReady", !picker);
				}
			}
			return;
		}
		if (!Number.isSafeInteger(message.request) || message.request <= serial) return;
		serial = message.request;
		if (message.type === "models") {
			if (!state.models || message.id !== state.current || !state.collapsed || pending || action) send({ type: "failed", request: serial });
			else void loadModels(serial, state.current);
			return;
		}
		if (message.type === "library") {
			if (!state.library || !state.collapsed || state.busy || pending || action) send({ type: "failed", request: serial });
			else void loadCards(serial);
			return;
		}
		if (["pin", "rescue", "delete", "deleteArchived", "rename", "favorite", "startCard", "chooseModel"].includes(message.type)) {
			void perform(message);
			return;
		}
		if (message.type !== "select") return;
		// Never overlap two host replaceMain operations. The native loading
		// surface also blocks taps until the matching request has settled.
		const row = state.history.find(item => item.sessionId === message.id);
		if (!row || pending || action || state.busy || !state.collapsed) {
			send({ type: "failed", request: serial });
			return;
		}
		pending = message;
		deadline = host.setTimeout(() => finish(message, false), 8000);
		Promise.resolve().then(() => {
			if (!disposed && pending === message) return state.select(row);
		}).then(() => checkVisible(message), async () => {
			// An opening can fail after replaceMain. Restore only if the failed
			// target is still selected and the previous save is still available.
			if (disposed || pending !== message) return;
			const latest = model.current;
			const previousRow = latest.history.find(item => item.sessionId === state.current);
			if (previousRow && state.current !== message.id && latest.current === message.id) {
				try { await latest.select(previousRow); } catch (_) { /* report failure below */ }
			}
			finish(message, false);
		});
	};
	publish();
	return {
		schedule() {
			if (disposed || refresh) return;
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
	}, [state.history, state.current, state.collapsed, state.play, !!state.library, !!state.models]);
}
