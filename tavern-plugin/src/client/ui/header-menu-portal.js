// Shared lightweight portal + viewport-clamped positioning helper for header popups.
// DSH 0.3.0+ clips non-portaled dropdowns inside the header slot container, so every
// header menu should portal to document.body with fixed viewport coordinates.
function resolveHeaderMenuCreatePortal() {
	if (typeof ReactDOM !== "undefined" && ReactDOM && typeof ReactDOM.createPortal === "function") {
		return ReactDOM.createPortal;
	}
	if (typeof require === "function") {
		try {
			const dom = require("react-dom");
			if (dom && typeof dom.createPortal === "function") return dom.createPortal;
		} catch (_) {}
	}
	return null;
}

function canPortalHeaderMenu() {
	return Boolean(typeof document !== "undefined" && document.body && resolveHeaderMenuCreatePortal());
}

function portalHeaderMenu(node) {
	if (!node) return null;
	const createPortal = resolveHeaderMenuCreatePortal();
	if (createPortal && typeof document !== "undefined" && document.body) {
		return createPortal(node, document.body);
	}
	return node;
}

function computeHeaderMenuPlacement(triggerRect, menuRect, viewport, options) {
	const opts = options || {};
	const margin = Number.isFinite(opts.margin) ? opts.margin : 12;
	const gap = Number.isFinite(opts.gap) ? opts.gap : 6;
	const defaultWidth = Number.isFinite(opts.defaultWidth) ? opts.defaultWidth : 296;
	const maxCap = Number.isFinite(opts.maxHeightCap) ? opts.maxHeightCap : 360;
	const align = opts.align === "right" ? "right" : "left";
	const vw = viewport && viewport.width > 0 ? viewport.width : 0;
	const vh = viewport && viewport.height > 0 ? viewport.height : 0;
	const measuredWidth = menuRect && menuRect.width > 0 ? menuRect.width : defaultWidth;
	const menuWidth = vw > 0 ? Math.min(measuredWidth, Math.max(0, vw - margin * 2)) : measuredWidth;
	const menuHeight = menuRect && menuRect.height > 0 ? menuRect.height : 0;

	let left = triggerRect
		? (align === "right" ? triggerRect.right - menuWidth : triggerRect.left)
		: margin;
	if (vw > 0) {
		const maxLeft = Math.max(margin, vw - margin - menuWidth);
		if (align !== "right" && left + menuWidth > vw - margin && triggerRect) {
			left = triggerRect.right - menuWidth;
		}
		left = Math.min(Math.max(left, margin), maxLeft);
	}

	const triggerTop = triggerRect ? triggerRect.top : 0;
	const triggerBottom = triggerRect ? triggerRect.bottom : 0;
	const below = vh > 0 ? Math.max(0, vh - margin - (triggerBottom + gap)) : maxCap;
	const above = vh > 0 ? Math.max(0, triggerTop - gap - margin) : 0;
	const openUp = vh > 0 && menuHeight > below && above > below;
	const availableHeight = openUp ? above : below;
	const maxHeight = vh > 0
		? Math.max(0, Math.min(maxCap, Math.floor(Math.min(vh * 0.6, availableHeight))))
		: maxCap;
	const renderedHeight = menuHeight > 0 ? Math.min(menuHeight, maxHeight || menuHeight) : 0;
	const top = openUp
		? Math.max(margin, Math.round(triggerTop - gap - renderedHeight))
		: Math.round(triggerBottom + gap);

	return {
		top: top,
		left: Math.round(left),
		maxHeight: maxHeight,
		side: openUp ? "up" : "down",
	};
}
