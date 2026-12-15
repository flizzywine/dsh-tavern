// Shared Clean-Room LittleWhiteBox (LWB) helper utilities for DSH Tavern st-compat.

export const XIAOBAIX_HOST_SOURCE = "xiaobaix-host";

export function safeClone(value) {
	if (value === undefined || value === null) return value;
	try {
		return structuredClone(value);
	} catch (_) {
		try {
			return JSON.parse(JSON.stringify(value));
		} catch (__) {
			return value;
		}
	}
}

export function parseBoolFlag(value, defaultValue = false) {
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	if (value === undefined || value === null || value === "") return defaultValue;
	const text = String(value).trim().toLowerCase();
	if (text === "true" || text === "on" || text === "1" || text === "yes") return true;
	if (text === "false" || text === "off" || text === "0" || text === "no") return false;
	return defaultValue;
}

export function parseListValue(raw) {
	if (Array.isArray(raw)) {
		return raw.map((item) => String(item).trim()).filter(Boolean);
	}
	if (raw === undefined || raw === null) return [];
	const text = String(raw).trim();
	if (!text) return [];
	if (text.startsWith("[")) {
		try {
			const parsed = JSON.parse(text);
			if (Array.isArray(parsed)) {
				return parsed.map((item) => String(item).trim()).filter(Boolean);
			}
		} catch (_) {
			// Fall through to comma split.
		}
	}
	return text.split(",").map((item) => item.trim()).filter(Boolean);
}

export function getStContext(win) {
	try {
		if (win && win.SillyTavern && typeof win.SillyTavern.getContext === "function") {
			return win.SillyTavern.getContext() || {};
		}
	} catch (_) {}
	return {};
}

export function resolveHelperFn(win, name) {
	if (win && win.TavernHelper && typeof win.TavernHelper[name] === "function") {
		return win.TavernHelper[name].bind(win.TavernHelper);
	}
	if (win && typeof win[name] === "function") {
		return win[name].bind(win);
	}
	return null;
}

export function isExternalLwbPluginPresent(win) {
	if (!win || typeof win !== "object") return false;
	if (win.__XB_IFRAME_HOST_BRIDGE__ && win.__XB_IFRAME_HOST_BRIDGE__.__dshLwbMock !== true) {
		return true;
	}
	if (
		win.LittleWhiteBox &&
		typeof win.LittleWhiteBox === "object" &&
		win.LittleWhiteBox.__dshLwbMock !== true &&
		(win.LittleWhiteBox.contextBridge || typeof win.LittleWhiteBox.assemblePrompt === "function")
	) {
		return true;
	}
	if (win.__XB_TASKS_FACADE__ && win.__dshLwbTasksMock !== true) {
		return true;
	}
	return false;
}

export function escapeCssUrl(url) {
	return String(url || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r|\n/g, "");
}
