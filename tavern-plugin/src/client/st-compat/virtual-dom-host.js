import {
	ST_LAYOUT_TARGET_SELECTORS,
	ST_VIRTUAL_DOM_CATEGORIES,
	ST_VIRTUAL_DOM_SPECS,
	ST_VIRTUAL_DOM_SPEC_BY_ID,
} from "./virtual-dom-specs.js";

const hostsByDocument = new WeakMap();
const ownerToDocument = new Map();
const globalMenuListeners = new Set();
const EMPTY_MENU_ITEMS = Object.freeze([]);
let ownerSequence = 0;
let activeDocument = null;

function safeSetAttribute(node, name, value) {
	if (node && typeof node.setAttribute === "function") {
		node.setAttribute(name, String(value));
	}
}

function safeRemoveAttribute(node, name) {
	if (node && typeof node.removeAttribute === "function") {
		node.removeAttribute(name);
	}
}

function safeGetAttribute(node, name) {
	if (node && typeof node.getAttribute === "function") {
		return node.getAttribute(name);
	}
	return null;
}

function safeAddEventListener(target, type, listener, options) {
	if (target && typeof target.addEventListener === "function") {
		target.addEventListener(type, listener, options);
	}
}

function safeRemoveEventListener(target, type, listener, options) {
	if (target && typeof target.removeEventListener === "function") {
		target.removeEventListener(type, listener, options);
	}
}

function safeSetStyle(node, prop, value, priority) {
	if (!node || !node.style) return;
	if (typeof node.style.setProperty === "function") {
		node.style.setProperty(prop, value, priority || "");
	} else {
		node.style[prop] = value;
	}
}

function makeRect(win, left = 0, top = 0, width = 0, height = 0) {
	const x = Number(left) || 0;
	const y = Number(top) || 0;
	const w = Number(width) || 0;
	const h = Number(height) || 0;
	if (win && typeof win.DOMRect === "function") {
		try {
			return new win.DOMRect(x, y, w, h);
		} catch (_) {
			// Fall through to plain rect object.
		}
	}
	return {
		x,
		y,
		left: x,
		top: y,
		width: w,
		height: h,
		right: x + w,
		bottom: y + h,
		toJSON() {
			return { x, y, left: x, top: y, width: w, height: h, right: x + w, bottom: y + h };
		},
	};
}

function resolveDocumentAndWindow(options) {
	const optWindow = options && options.window;
	const optDoc = options && options.document;
	const doc = optDoc || (optWindow && optWindow.document) || (typeof document !== "undefined" ? document : null);
	const win = optWindow || (doc && doc.defaultView) || (typeof window !== "undefined" ? window : null);
	return { doc, win };
}

function resolveHost(options) {
	if (options && options.ownerId && ownerToDocument.has(options.ownerId)) {
		const doc = ownerToDocument.get(options.ownerId);
		return (doc && hostsByDocument.get(doc)) || null;
	}
	if (options && (options.document || options.window)) {
		const { doc } = resolveDocumentAndWindow(options);
		return (doc && hostsByDocument.get(doc)) || null;
	}
	if (activeDocument && hostsByDocument.has(activeDocument)) {
		return hostsByDocument.get(activeDocument);
	}
	if (typeof document !== "undefined" && hostsByDocument.has(document)) {
		return hostsByDocument.get(document);
	}
	return null;
}

function queryFirst(doc, selectors) {
	if (!doc || typeof doc.querySelector !== "function") return null;
	for (const selector of selectors) {
		try {
			const match = doc.querySelector(selector);
			if (match) return match;
		} catch (_) {
			// Ignore unsupported selectors in minimal test mocks.
		}
	}
	return null;
}

function findScrollableAssistantViewport(doc, win) {
	if (!doc || typeof doc.querySelector !== "function") return null;
	let node = doc.querySelector(".dsh-tavern-assistant");
	while (node && node !== doc.body) {
		try {
			const style = win && typeof win.getComputedStyle === "function" ? win.getComputedStyle(node) : null;
			const rect = typeof node.getBoundingClientRect === "function" ? node.getBoundingClientRect() : null;
			if (style && /auto|scroll/.test(String(style.overflowY || "")) && rect && rect.height > 0) {
				return node;
			}
		} catch (_) {
			// Ignore style errors on detached/mock nodes.
		}
		node = node.parentElement;
	}
	return null;
}

function resolveTargetRect(host, anchorTarget, id) {
	const { doc, win } = host;
	for (const owner of Array.from(host.owners.values()).reverse()) {
		if (typeof owner.resolveAnchorRect === "function") {
			const custom = owner.resolveAnchorRect(anchorTarget, id, doc);
			if (custom) return custom;
		}
	}
	const selectors = ST_LAYOUT_TARGET_SELECTORS[anchorTarget] || [];
	const target = queryFirst(doc, selectors)
		|| (anchorTarget === "chat" ? findScrollableAssistantViewport(doc, win) : null);
	if (target && typeof target.getBoundingClientRect === "function") {
		return target.getBoundingClientRect();
	}
	if (anchorTarget === "topbar") {
		const chatTarget = queryFirst(doc, ST_LAYOUT_TARGET_SELECTORS.chat) || findScrollableAssistantViewport(doc, win);
		if (chatTarget && typeof chatTarget.getBoundingClientRect === "function") {
			const chatRect = chatTarget.getBoundingClientRect();
			return makeRect(win, chatRect.left, 0, chatRect.width, Math.max(0, chatRect.top));
		}
	}
	if (anchorTarget === "composer") {
		const chatTarget = queryFirst(doc, ST_LAYOUT_TARGET_SELECTORS.chat) || findScrollableAssistantViewport(doc, win);
		if (chatTarget && typeof chatTarget.getBoundingClientRect === "function") {
			const chatRect = chatTarget.getBoundingClientRect();
			const viewportHeight = Number(win && win.innerHeight) || 0;
			const height = viewportHeight > chatRect.bottom ? viewportHeight - chatRect.bottom : 0;
			return makeRect(win, chatRect.left, chatRect.bottom, chatRect.width, height);
		}
	}
	return makeRect(win, 0, 0, 0, 0);
}

function applyProxyVisibility(node, visible, container, win) {
	if (!node) return;
	node.__dshStProxyVisible = Boolean(visible);
	node.hidden = !visible;
	safeSetAttribute(node, "aria-hidden", visible ? "false" : "true");
	if (node.style) {
		safeSetStyle(node, "display", visible ? "inline-block" : "none");
		if (visible) {
			safeSetStyle(node, "position", "relative");
			safeSetStyle(node, "width", "1px");
			safeSetStyle(node, "height", "1px");
		}
	}
	if (!node.__dshStVisibilityShimmed) {
		node.__dshStVisibilityShimmed = true;
		const nativeGetClientRects = typeof node.getClientRects === "function" ? node.getClientRects.bind(node) : null;
		node.getClientRects = function () {
			if (!node.__dshStProxyVisible) return [];
			if (nativeGetClientRects) {
				try {
					const nativeRects = nativeGetClientRects();
					if (nativeRects && nativeRects.length > 0) return nativeRects;
				} catch (_) {
					// Fall back to synthetic rect.
				}
			}
			return [makeRect(win, -10000, 0, 1, 1)];
		};
		node.getBoundingClientRect = function () {
			if (!node.__dshStProxyVisible) return makeRect(win, 0, 0, 0, 0);
			return makeRect(win, -10000, 0, 1, 1);
		};
		try {
			Object.defineProperty(node, "offsetParent", {
				configurable: true,
				get() {
					if (!node.__dshStProxyVisible) return null;
					return container || (node.ownerDocument && node.ownerDocument.body) || null;
				},
			});
		} catch (_) {
			// Ignore non-configurable environments.
		}
	}
}

function isHiddenMenuElement(node, win) {
	if (!node || node.hidden === true) return true;
	const ariaHidden = safeGetAttribute(node, "aria-hidden");
	if (ariaHidden === "true" && node.style && node.style.display === "none") return true;
	if (node.style && String(node.style.display || "").toLowerCase() === "none") return true;
	if (win && typeof win.getComputedStyle === "function") {
		try {
			const computed = win.getComputedStyle(node);
			if (computed && computed.display === "none") return true;
		} catch (_) {
			// Ignore computed style errors.
		}
	}
	return false;
}

function extractIconInfo(item) {
	let icon = "";
	let iconSrc = "";
	if (!item || typeof item.querySelector !== "function") return { icon, iconSrc };
	const iconNode = item.querySelector("i[class], span[class*='fa-'], .menu_button_icon");
	if (iconNode) {
		icon = String(iconNode.className || safeGetAttribute(iconNode, "class") || "").trim();
	}
	const imgNode = item.querySelector("img[src]");
	if (imgNode) {
		iconSrc = String(safeGetAttribute(imgNode, "src") || imgNode.src || "").trim();
	}
	return { icon, iconSrc };
}

function resolveMenuClickTarget(item) {
	if (!item || typeof item.matches !== "function") return item;
	if (item.matches("button, a, .list-group-item, .interactable, [role='menuitem']")) {
		return item;
	}
	if (typeof item.querySelectorAll === "function") {
		const candidates = item.querySelectorAll("button, a, .list-group-item, .interactable, [role='menuitem']");
		if (candidates && candidates.length === 1) return candidates[0];
	}
	return item;
}

function readExtensionsMenuItems(menuRoot, win) {
	if (!menuRoot || !menuRoot.children) return EMPTY_MENU_ITEMS;
	const ignoredTags = new Set(["STYLE", "SCRIPT", "TEMPLATE", "LINK", "META"]);
	const items = [];
	const children = Array.from(menuRoot.children);
	for (let index = 0; index < children.length; index++) {
		const child = children[index];
		if (!child || child.nodeType !== 1) continue;
		const tag = String(child.tagName || "").toUpperCase();
		if (ignoredTags.has(tag)) continue;
		if (isHiddenMenuElement(child, win)) continue;
		const target = resolveMenuClickTarget(child);
		const id = String(child.id || (target && target.id) || "").trim();
		const text = String(child.textContent || "").replace(/\s+/g, " ").trim();
		const label = text
			|| String(safeGetAttribute(child, "title") || safeGetAttribute(child, "aria-label") || "").trim()
			|| String(safeGetAttribute(target, "title") || safeGetAttribute(target, "aria-label") || "").trim()
			|| id;
		if (!label && !id) continue;
		const { icon, iconSrc } = extractIconInfo(child);
		const disabled = Boolean(
			child.disabled
			|| (target && target.disabled)
			|| safeGetAttribute(child, "aria-disabled") === "true"
			|| safeGetAttribute(target, "aria-disabled") === "true"
		);
		const key = id ? `id:${id}` : `idx:${index}:${label}`;
		items.push(Object.freeze({
			key,
			id,
			label: label || id,
			icon,
			iconSrc,
			disabled,
			element: child,
			target,
			click() {
				if (disabled) return;
				const clickNode = target || child;
				if (clickNode && typeof clickNode.click === "function") {
					clickNode.click();
				} else if (clickNode && typeof clickNode.dispatchEvent === "function" && win && typeof win.MouseEvent === "function") {
					clickNode.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
				}
			},
		}));
	}
	return items.length ? Object.freeze(items) : EMPTY_MENU_ITEMS;
}

function menuItemsEqual(prev, next) {
	if (prev === next) return true;
	if (!prev || !next || prev.length !== next.length) return false;
	for (let i = 0; i < prev.length; i++) {
		const a = prev[i];
		const b = next[i];
		if (
			a.key !== b.key
			|| a.id !== b.id
			|| a.label !== b.label
			|| a.icon !== b.icon
			|| a.iconSrc !== b.iconSrc
			|| a.disabled !== b.disabled
			|| a.target !== b.target
		) {
			return false;
		}
	}
	return true;
}

function createVirtualDomHostInstance(doc, win, options) {
	const body = doc.body;
	const createdContainers = [];
	const ownedNodes = new Map();
	const allNodes = new Map();
	let styleNode = null;
	let chatAdoption = null;
	let menuObserver = null;
	let layoutResizeObserver = null;
	let layoutRaf = null;
	let observedLayoutTargets = new Set();
	const anchorLayoutCache = new Map();
	let menuItems = EMPTY_MENU_ITEMS;
	const menuListeners = new Set();
	const cleanups = [];

	const host = {
		doc,
		win,
		owners: new Map(),
		ownedNodes,
		allNodes,
		state: {
			generating: false,
			onStopGeneration: null,
			onStartNewChat: null,
			lastCharacterRef: undefined,
			lastCharacterJsonData: undefined,
		},
		getMenuItems() {
			return menuItems;
		},
		subscribeMenu(listener) {
			if (typeof listener !== "function") return () => {};
			menuListeners.add(listener);
			return () => { menuListeners.delete(listener); };
		},
		notifyMenu(nextItems) {
			if (menuItemsEqual(menuItems, nextItems)) return;
			menuItems = nextItems;
			for (const listener of Array.from(menuListeners)) {
				try { listener(menuItems); } catch (_) {}
			}
			for (const listener of Array.from(globalMenuListeners)) {
				try { listener(menuItems); } catch (_) {}
			}
		},
		refreshMenu() {
			const menuRoot = allNodes.get("extensionsMenu") || (typeof doc.getElementById === "function" ? doc.getElementById("extensionsMenu") : null);
			const next = readExtensionsMenuItems(menuRoot, win);
			host.notifyMenu(next);
			return menuItems;
		},
		refreshLayout() {
			for (const spec of ST_VIRTUAL_DOM_SPECS) {
				if (spec.category !== ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR) continue;
				const node = ownedNodes.get(spec.id);
				if (!node) continue;
				const rect = resolveTargetRect(host, spec.anchorTarget, spec.id);
				if (node.style) {
					const layoutKey = `${rect.left},${rect.top},${rect.width},${rect.height}`;
					if (anchorLayoutCache.get(spec.id) === layoutKey) continue;
					anchorLayoutCache.set(spec.id, layoutKey);
					safeSetStyle(node, "left", `${rect.left}px`);
					safeSetStyle(node, "top", `${rect.top}px`);
					safeSetStyle(node, "width", `${rect.width}px`);
					safeSetStyle(node, "height", `${rect.height}px`);
					safeSetStyle(node, "--dsh-layout", layoutKey);
				}
			}
		},
		destroy() {
			if (menuObserver) {
				try { menuObserver.disconnect(); } catch (_) {}
				menuObserver = null;
			}
			if (layoutResizeObserver) {
				try { layoutResizeObserver.disconnect(); } catch (_) {}
				layoutResizeObserver = null;
			}
			observedLayoutTargets.clear();
			anchorLayoutCache.clear();
			host.state.lastCharacterRef = undefined;
			host.state.lastCharacterJsonData = undefined;
			if (layoutRaf !== null && win && typeof win.cancelAnimationFrame === "function") {
				win.cancelAnimationFrame(layoutRaf);
				layoutRaf = null;
			}
			for (const fn of cleanups.splice(0)) {
				try { fn(); } catch (_) {}
			}
			if (chatAdoption) {
				if (chatAdoption.adopted) {
					safeRemoveAttribute(chatAdoption.node, "id");
					delete chatAdoption.node.tavernCompatibilityIdOwner;
					delete chatAdoption.node.tavernCompatibilityOwners;
				} else if (typeof chatAdoption.node.remove === "function") {
					chatAdoption.node.remove();
				}
				chatAdoption = null;
			}
			for (const container of createdContainers.splice(0)) {
				if (container && typeof container.remove === "function") container.remove();
			}
			if (styleNode && typeof styleNode.remove === "function") {
				styleNode.remove();
			}
			styleNode = null;
			ownedNodes.clear();
			allNodes.clear();
			host.notifyMenu(EMPTY_MENU_ITEMS);
			menuListeners.clear();
			hostsByDocument.delete(doc);
			if (activeDocument === doc) activeDocument = null;
			if (win && win.__dshStVirtualDomHost === host) {
				delete win.__dshStVirtualDomHost;
			}
		},
	};

	// Inject minimal stylesheet for the transparent overlay and clickable script children.
	if (doc.head && typeof doc.head.appendChild === "function" && typeof doc.createElement === "function") {
		styleNode = doc.createElement("style");
		safeSetAttribute(styleNode, "data-dsh-st-virtual-dom-style", "");
		styleNode.textContent = [
			'[data-dsh-st-virtual-dom="overlay"]{position:fixed;inset:0;pointer-events:none;z-index:40;overflow:visible;}',
			'[data-dsh-st-virtual-dom="overlay"]>[data-dsh-st-anchor]{position:fixed;pointer-events:none;margin:0;padding:0;border:0;background:transparent;overflow:visible;}',
			'[data-dsh-st-virtual-dom="overlay"]>[data-dsh-st-anchor]>*{pointer-events:auto;}',
		].join("");
		doc.head.appendChild(styleNode);
	}

	// Create 4 category containers.
	const inertContainer = doc.createElement("div");
	safeSetAttribute(inertContainer, "data-dsh-st-virtual-dom", ST_VIRTUAL_DOM_CATEGORIES.INERT);
	inertContainer.hidden = true;
	safeSetAttribute(inertContainer, "aria-hidden", "true");
	safeSetAttribute(inertContainer, "inert", "");

	const stateProxyContainer = doc.createElement("div");
	safeSetAttribute(stateProxyContainer, "data-dsh-st-virtual-dom", ST_VIRTUAL_DOM_CATEGORIES.STATE_PROXY);
	safeSetAttribute(stateProxyContainer, "aria-hidden", "true");
	safeSetAttribute(
		stateProxyContainer,
		"style",
		"position:fixed;left:-10000px;top:0;width:2px;height:2px;overflow:hidden;pointer-events:none;opacity:0;"
	);

	const overlayContainer = doc.createElement("div");
	safeSetAttribute(overlayContainer, "data-dsh-st-virtual-dom", ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR);
	safeSetAttribute(overlayContainer, "data-dsh-st-virtual-dom", "overlay");
	safeSetAttribute(
		overlayContainer,
		"style",
		"position:fixed;inset:0;pointer-events:none;z-index:40;overflow:visible;"
	);

	const uiSlotContainer = doc.createElement("div");
	safeSetAttribute(uiSlotContainer, "data-dsh-st-virtual-dom", ST_VIRTUAL_DOM_CATEGORIES.UI_SLOT);
	uiSlotContainer.hidden = true;
	safeSetAttribute(uiSlotContainer, "aria-hidden", "true");

	if (body && typeof body.appendChild === "function") {
		body.appendChild(inertContainer);
		body.appendChild(stateProxyContainer);
		body.appendChild(overlayContainer);
		body.appendChild(uiSlotContainer);
		createdContainers.push(inertContainer, stateProxyContainer, overlayContainer, uiSlotContainer);
	}

	// Helper to find existing element by ID without throwing on minimal mocks.
	const existingById = id => (typeof doc.getElementById === "function" ? doc.getElementById(id) : null);

	// Mount all declarative specs.
	for (const spec of ST_VIRTUAL_DOM_SPECS) {
		const existing = existingById(spec.id);
		if (existing) {
			allNodes.set(spec.id, existing);
			continue;
		}

		// Special coordination for #chat (shared with trusted host facade).
		if (spec.id === "chat") {
			const scrollPane = typeof doc.querySelector === "function" ? doc.querySelector(spec.adoptSelector) : null;
			if (
				scrollPane
				&& !scrollPane.id
				&& typeof scrollPane.setAttribute === "function"
				&& typeof scrollPane.removeAttribute === "function"
			) {
				scrollPane.id = "chat";
				scrollPane.tavernCompatibilityIdOwner = true;
				chatAdoption = { node: scrollPane, adopted: true };
				ownedNodes.set("chat", scrollPane);
				allNodes.set("chat", scrollPane);
			} else {
				const chatNode = doc.createElement("div");
				chatNode.id = "chat";
				safeSetAttribute(chatNode, "data-dsh-st-virtual-dom-node", "chat");
				safeSetStyle(chatNode, "display", "contents", "important");
				chatNode.getBoundingClientRect = function () {
					const pane = typeof doc.querySelector === "function" ? doc.querySelector(spec.adoptSelector) : null;
					const target = pane || doc.documentElement;
					return target && typeof target.getBoundingClientRect === "function"
						? target.getBoundingClientRect()
						: makeRect(win, 0, 0, 0, 0);
				};
				if (body && typeof body.appendChild === "function") {
					body.appendChild(chatNode);
				}
				chatAdoption = { node: chatNode, adopted: false };
				ownedNodes.set("chat", chatNode);
				allNodes.set("chat", chatNode);
			}
			continue;
		}

		const node = doc.createElement(spec.tag);
		node.id = spec.id;
		safeSetAttribute(node, "data-dsh-st-virtual-dom", spec.category);
		if (spec.className) node.className = spec.className;
		if (spec.attributes) {
			for (const [attr, value] of Object.entries(spec.attributes)) {
				safeSetAttribute(node, attr, value);
			}
		}
		if (spec.options && typeof node.appendChild === "function") {
			for (const opt of spec.options) {
				const optionEl = doc.createElement("option");
				optionEl.value = opt.value;
				optionEl.textContent = opt.label;
				node.appendChild(optionEl);
			}
		}

		let parent = null;
		if (spec.parentId) {
			parent = ownedNodes.get(spec.parentId) || allNodes.get(spec.parentId) || null;
		}
		if (!parent) {
			if (spec.category === ST_VIRTUAL_DOM_CATEGORIES.INERT) parent = inertContainer;
			else if (spec.category === ST_VIRTUAL_DOM_CATEGORIES.STATE_PROXY) parent = stateProxyContainer;
			else if (spec.category === ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR) parent = overlayContainer;
			else if (spec.category === ST_VIRTUAL_DOM_CATEGORIES.UI_SLOT) parent = uiSlotContainer;
		}
		if (parent && typeof parent.appendChild === "function") {
			parent.appendChild(node);
		}

		// Category-specific behaviors.
		if (spec.category === ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR) {
			safeSetAttribute(node, "data-dsh-st-anchor", spec.anchorTarget);
			safeSetStyle(node, "position", "fixed");
			safeSetStyle(node, "pointer-events", "none");
			node.getBoundingClientRect = function () {
				return resolveTargetRect(host, spec.anchorTarget, spec.id);
			};
		} else if (spec.id === "mes_stop") {
			applyProxyVisibility(node, false, stateProxyContainer, win);
			const onStopClick = () => {
				for (const owner of Array.from(host.owners.values()).reverse()) {
					if (typeof owner.onStopGeneration === "function") {
						owner.onStopGeneration();
						return;
					}
				}
				if (typeof host.state.onStopGeneration === "function") {
					host.state.onStopGeneration();
					return;
				}
				try {
					const ctx = win && win.SillyTavern && typeof win.SillyTavern.getContext === "function"
						? win.SillyTavern.getContext()
						: null;
					if (ctx && typeof ctx.stopGeneration === "function") {
						Promise.resolve(ctx.stopGeneration()).catch(function () {});
					}
				} catch (_) {}
			};
			safeAddEventListener(node, "click", onStopClick);
			cleanups.push(() => safeRemoveEventListener(node, "click", onStopClick));
		} else if (spec.id === "send_but") {
			applyProxyVisibility(node, true, stateProxyContainer, win);
			node.disabled = false;
			safeSetAttribute(node, "aria-disabled", "false");
		} else if (spec.id === "option_start_new_chat") {
			const onNewChat = (event) => {
				if (host.dispatchingNativeNewChat || (event && event.detail && event.detail.fromHost === true)) return;
				for (const owner of Array.from(host.owners.values()).reverse()) {
					if (typeof owner.onStartNewChat === "function") {
						owner.onStartNewChat();
						return;
					}
				}
				if (typeof host.state.onStartNewChat === "function") {
					host.state.onStartNewChat();
				}
			};
			safeAddEventListener(node, "click", onNewChat);
			safeAddEventListener(node, "dsh-st-start-new-chat", onNewChat);
			cleanups.push(() => {
				safeRemoveEventListener(node, "click", onNewChat);
				safeRemoveEventListener(node, "dsh-st-start-new-chat", onNewChat);
			});
		}

		ownedNodes.set(spec.id, node);
		allNodes.set(spec.id, node);
	}

	// Observe #extensionsMenu for dynamic UI slot projection.
	const menuRoot = allNodes.get("extensionsMenu");
	const ObserverCtor = (options && options.MutationObserver) || (win && win.MutationObserver);
	if (menuRoot && typeof ObserverCtor === "function") {
		try {
			menuObserver = new ObserverCtor(() => {
				host.refreshMenu();
			});
			menuObserver.observe(menuRoot, {
				childList: true,
				subtree: true,
				characterData: true,
				attributes: true,
			});
			host.refreshMenu();
		} catch (_) {
			menuObserver = null;
		}
	}

	// Keep layout anchors synchronized on resize/scroll.
	const hasMountedAnchorChildren = () => {
		for (const spec of ST_VIRTUAL_DOM_SPECS) {
			if (spec.category !== ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR) continue;
			const node = ownedNodes.get(spec.id);
			if (node && ((node.childElementCount || 0) > 0 || (node.childNodes && node.childNodes.length > 0))) {
				return true;
			}
		}
		return false;
	};
	const isInnerChatScrollTarget = target => {
		if (!target || target === win || target === doc || target === doc.documentElement || target === doc.body) {
			return false;
		}
		try {
			if (typeof target.matches === "function" && target.matches("[data-conversation-scroll]")) {
				return true;
			}
			if (typeof target.closest === "function" && target.closest("[data-conversation-scroll]")) {
				return true;
			}
		} catch (_) {
			// 忽略极简测试 DOM 中不支持的选择器错误。
		}
		return false;
	};
	const scheduleLayoutRefresh = () => {
		if (layoutRaf !== null) return;
		if (win && typeof win.requestAnimationFrame === "function") {
			layoutRaf = win.requestAnimationFrame(() => {
				layoutRaf = null;
				host.refreshLayout();
			});
		} else {
			host.refreshLayout();
		}
	};
	// 滚动热路径短路：若无脚本向布局锚点挂载子元素，或仅为聊天列表内部滚动，
	// 无需每帧触发 querySelector + getBoundingClientRect() 重算。
	const onScroll = event => {
		if (!hasMountedAnchorChildren()) return;
		if (event && isInnerChatScrollTarget(event.target)) return;
		scheduleLayoutRefresh();
	};
	const ResizeCtor = (options && options.ResizeObserver) || (win && win.ResizeObserver);
	if (typeof ResizeCtor === "function") {
		try {
			layoutResizeObserver = new ResizeCtor(scheduleLayoutRefresh);
			for (const selectors of Object.values(ST_LAYOUT_TARGET_SELECTORS)) {
				const target = queryFirst(doc, selectors);
				if (target && !observedLayoutTargets.has(target)) {
					observedLayoutTargets.add(target);
					layoutResizeObserver.observe(target);
				}
			}
		} catch (_) {
			layoutResizeObserver = null;
		}
	}
	if (win) {
		const scrollListenerOptions = { capture: true, passive: true };
		safeAddEventListener(win, "resize", scheduleLayoutRefresh);
		safeAddEventListener(win, "scroll", onScroll, scrollListenerOptions);
		cleanups.push(() => {
			safeRemoveEventListener(win, "resize", scheduleLayoutRefresh);
			safeRemoveEventListener(win, "scroll", onScroll, scrollListenerOptions);
		});
	}

	host.refreshLayout();
	hostsByDocument.set(doc, host);
	activeDocument = doc;
	if (win) {
		win.__dshStVirtualDomHost = host;
	}
	return host;
}

function setFieldValue(node, value) {
	if (!node || value === undefined) return;
	const next = value === null ? "" : String(value);
	if ("value" in node || node.tagName === "INPUT" || node.tagName === "TEXTAREA" || node.tagName === "SELECT") {
		node.value = next;
	}
	if (node.tagName === "INPUT") {
		safeSetAttribute(node, "value", next);
	}
}

export function syncStVirtualDomState(state, options = {}) {
	if (!state || typeof state !== "object") return false;
	const host = resolveHost(options);
	if (!host) return false;
	const { doc, win, allNodes, ownedNodes } = host;
	const stateProxyContainer = doc && typeof doc.querySelector === "function"
		? doc.querySelector('[data-dsh-st-virtual-dom="state-proxy"]')
		: null;

	if (typeof state.onStopGeneration === "function" || state.onStopGeneration === null) {
		host.state.onStopGeneration = state.onStopGeneration;
	}
	if (typeof state.onStartNewChat === "function" || state.onStartNewChat === null) {
		host.state.onStartNewChat = state.onStartNewChat;
	}

	if (typeof state.generating === "boolean") {
		host.state.generating = state.generating;
		const mesStop = ownedNodes.get("mes_stop") || allNodes.get("mes_stop");
		if (mesStop) {
			applyProxyVisibility(mesStop, state.generating, stateProxyContainer, win);
			safeSetAttribute(mesStop, "data-generating", state.generating ? "true" : "false");
		}
		const sendBut = ownedNodes.get("send_but");
		if (sendBut) {
			applyProxyVisibility(sendBut, !state.generating, stateProxyContainer, win);
			sendBut.disabled = state.generating;
			safeSetAttribute(sendBut, "aria-disabled", state.generating ? "true" : "false");
			safeSetAttribute(sendBut, "data-generating", state.generating ? "true" : "false");
		}
	}

	const formCreate = allNodes.get("form_create");
	if (formCreate && typeof state.actiontype === "string") {
		safeSetAttribute(formCreate, "actiontype", state.actiontype);
	}

	const character = state.character && typeof state.character === "object" ? state.character : null;
	const charData = character && character.data && typeof character.data === "object" ? character.data : null;

	const avatarUrl = state.avatarUrl !== undefined
		? state.avatarUrl
		: (character && character.avatar !== undefined ? character.avatar : undefined);
	if (avatarUrl !== undefined) {
		setFieldValue(allNodes.get("avatar_url_pole"), avatarUrl);
	}

	if (state.characterJsonData !== undefined) {
		if (host.state.lastCharacterJsonData !== state.characterJsonData) {
			host.state.lastCharacterJsonData = state.characterJsonData;
			host.state.lastCharacterRef = character || null;
			setFieldValue(allNodes.get("character_json_data"), state.characterJsonData);
		}
	} else if (character && character !== host.state.lastCharacterRef) {
		let jsonData;
		if (typeof character.json_data === "string") {
			jsonData = character.json_data;
		} else {
			try {
				jsonData = JSON.stringify(character);
			} catch (_) {
				jsonData = "";
			}
		}
		host.state.lastCharacterRef = character;
		if (jsonData !== host.state.lastCharacterJsonData) {
			host.state.lastCharacterJsonData = jsonData;
			setFieldValue(allNodes.get("character_json_data"), jsonData);
		}
	}

	const fieldMap = [
		["name_input", state.characterName !== undefined ? state.characterName : (character && character.name)],
		["description_textarea", state.description !== undefined ? state.description : (character && character.description)],
		["personality_textarea", state.personality !== undefined ? state.personality : (character && character.personality)],
		["scenario_textarea", state.scenario !== undefined ? state.scenario : (character && character.scenario)],
		["firstmessage_textarea", state.firstMes !== undefined ? state.firstMes : (character && character.first_mes)],
		["mes_example_textarea", state.mesExample !== undefined ? state.mesExample : (character && character.mes_example)],
		[
			"character_note_textarea",
			state.characterNote !== undefined
				? state.characterNote
				: (
					(charData && charData.character_note !== undefined ? charData.character_note : undefined)
					?? (character && character.character_note !== undefined ? character.character_note : undefined)
					?? (charData && charData.extensions && charData.extensions.depth_prompt ? charData.extensions.depth_prompt.prompt : undefined)
				),
		],
	];
	for (const [id, value] of fieldMap) {
		if (value !== undefined) setFieldValue(allNodes.get(id), value);
	}

	if (state.userAvatar !== undefined) {
		const img = allNodes.get("user_avatar_image");
		if (img) {
			const src = String(state.userAvatar || "").trim();
			if (src) {
				safeSetAttribute(img, "src", src);
				img.src = src;
			} else {
				safeRemoveAttribute(img, "src");
			}
		}
	}

	if (state.worldInfoSortOrder !== undefined) {
		setFieldValue(allNodes.get("world_info_sort_order"), state.worldInfoSortOrder);
	}

	if (state.refreshLayout) {
		host.refreshLayout();
	}

	return true;
}

export function getStExtensionsMenuItems(options = {}) {
	const host = resolveHost(options);
	return host ? host.getMenuItems() : EMPTY_MENU_ITEMS;
}

export function subscribeStExtensionsMenuItems(listener, options = {}) {
	if (typeof listener !== "function") return () => {};
	if (options && (options.document || options.window || options.ownerId)) {
		const host = resolveHost(options);
		if (host) return host.subscribeMenu(listener);
	}
	globalMenuListeners.add(listener);
	return () => {
		globalMenuListeners.delete(listener);
	};
}

export function uninstallStVirtualDomHost(ownerId, options = {}) {
	if (!ownerId) return false;
	const doc = (options && options.document) || ownerToDocument.get(ownerId) || null;
	const host = (doc && hostsByDocument.get(doc)) || null;
	ownerToDocument.delete(ownerId);
	if (!host || !host.owners.has(ownerId)) return false;
	host.owners.delete(ownerId);
	if (host.owners.size === 0) {
		host.destroy();
	}
	return true;
}

export function installStVirtualDomHost(options = {}) {
	const { doc, win } = resolveDocumentAndWindow(options);
	if (!doc || typeof doc.createElement !== "function") {
		const noopOwnerId = options.ownerId || `st-vdom-noop:${++ownerSequence}`;
		return {
			ownerId: noopOwnerId,
			sync() { return false; },
			uninstall() { return false; },
			getNode() { return null; },
			getExtensionsMenuItems() { return EMPTY_MENU_ITEMS; },
			subscribeExtensionsMenu() { return () => {}; },
			refreshLayout() {},
			refreshExtensionsMenu() { return EMPTY_MENU_ITEMS; },
		};
	}

	const ownerId = options.ownerId || `st-vdom:${++ownerSequence}`;
	let host = hostsByDocument.get(doc);
	if (!host) {
		host = createVirtualDomHostInstance(doc, win, options);
	} else {
		activeDocument = doc;
	}

	host.owners.set(ownerId, {
		onStopGeneration: typeof options.onStopGeneration === "function" ? options.onStopGeneration : null,
		onStartNewChat: typeof options.onStartNewChat === "function" ? options.onStartNewChat : null,
		resolveAnchorRect: typeof options.resolveAnchorRect === "function" ? options.resolveAnchorRect : null,
	});
	ownerToDocument.set(ownerId, doc);

	if (options.state && typeof options.state === "object") {
		syncStVirtualDomState(options.state, { document: doc, window: win, ownerId });
	}

	return {
		ownerId,
		sync(nextState) {
			return syncStVirtualDomState(nextState, { document: doc, window: win, ownerId });
		},
		uninstall() {
			return uninstallStVirtualDomHost(ownerId, { document: doc });
		},
		getNode(id) {
			return host.allNodes.get(id) || (typeof doc.getElementById === "function" ? doc.getElementById(id) : null);
		},
		getExtensionsMenuItems() {
			return host.getMenuItems();
		},
		subscribeExtensionsMenu(listener) {
			return host.subscribeMenu(listener);
		},
		refreshLayout() {
			host.refreshLayout();
		},
		refreshExtensionsMenu() {
			return host.refreshMenu();
		},
	};
}

export function notifyStVirtualDomNewChat(detail = {}, options = {}) {
	const { doc, win } = resolveDocumentAndWindow(options);
	const targetDoc = doc || activeDocument;
	if (!targetDoc) return false;
	const host = hostsByDocument.get(targetDoc) || null;
	const info = detail && typeof detail === "object" ? detail : {};
	const sessionId = info.sessionId ? String(info.sessionId) : "";
	if (host && sessionId && info.force !== true && host.lastNotifiedNewChatSessionId === sessionId) {
		return false;
	}
	const compatLwb = win && win.__dshStCompat && win.__dshStCompat.lwb;
	if (compatLwb) {
		try {
			if (typeof compatLwb.resetSessionState === "function") {
				compatLwb.resetSessionState();
			} else if (compatLwb.iframeBridge && typeof compatLwb.iframeBridge.resetSessionState === "function") {
				compatLwb.iframeBridge.resetSessionState();
			}
		} catch (_) {}
	}
	const node = (host && host.allNodes.get("option_start_new_chat"))
		|| (typeof targetDoc.getElementById === "function" ? targetDoc.getElementById("option_start_new_chat") : null);
	if (!node || typeof node.dispatchEvent !== "function") return false;
	if (host && sessionId) host.lastNotifiedNewChatSessionId = sessionId;
	if (host) host.dispatchingNativeNewChat = true;
	try {
		const payload = Object.assign({}, info, { fromHost: true });
		if (win && typeof win.MouseEvent === "function") {
			node.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true }));
		} else if (win && typeof win.Event === "function") {
			node.dispatchEvent(new win.Event("click", { bubbles: true, cancelable: true }));
		} else if (typeof Event === "function") {
			node.dispatchEvent(new Event("click", { bubbles: true, cancelable: true }));
		}
		if (win && typeof win.CustomEvent === "function") {
			node.dispatchEvent(new win.CustomEvent("dsh-st-start-new-chat", { bubbles: true, detail: payload }));
		} else if (typeof CustomEvent === "function") {
			node.dispatchEvent(new CustomEvent("dsh-st-start-new-chat", { bubbles: true, detail: payload }));
		}
		return true;
	} catch (_) {
		return false;
	} finally {
		if (host) host.dispatchingNativeNewChat = false;
	}
}

export function isStVirtualDomNode(node) {
	return Boolean(node && typeof node.getAttribute === "function" && node.getAttribute("data-dsh-st-virtual-dom"));
}

export function resolveStVirtualSendButton(doc) {
	if (!doc || typeof doc.getElementById !== "function") return null;
	const existing = doc.getElementById("send_but");
	return isStVirtualDomNode(existing) ? existing : null;
}

export { ST_VIRTUAL_DOM_CATEGORIES, ST_VIRTUAL_DOM_SPECS, ST_VIRTUAL_DOM_SPEC_BY_ID };
