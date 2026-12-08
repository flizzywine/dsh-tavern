// Tavern client i18n runtime — follows DSH's native `locale` service (`@deepseek-ai/dsh-client-locale`).
// Source-of-truth strings live in `tavern-plugin/locales/zh.json`; English translations live in
// `tavern-plugin/locales/en.json`. Missing or empty English entries automatically fall back to Chinese.
const TAVERN_LOCALE_NS = "dshTavern";
const TAVERN_LOCALE_ZH = __TAVERN_LOCALE_ZH__;
const TAVERN_LOCALE_EN = __TAVERN_LOCALE_EN__;

let tavernLocaleService = null;
let tavernLocaleOverride = null;
let tavernResolvedLocaleCache = null;
const tavernLocaleListeners = new Set();

function notifyTavernLocaleListeners() {
	tavernResolvedLocaleCache = null;
	for (const listener of tavernLocaleListeners) {
		try { listener(); } catch (_) {}
	}
}

function normalizeTavernLocale(value) {
	const raw = String(value || "").trim().toLowerCase();
	if (!raw) return "zh";
	if (raw.startsWith("zh")) return "zh";
	if (raw.startsWith("en")) return "en";
	return raw;
}

function readCachedTavernLocale() {
	try {
		return typeof localStorage !== "undefined" ? localStorage.getItem("dsh-tavern:locale") || "" : "";
	} catch (_) {
		return "";
	}
}

function writeCachedTavernLocale(locale) {
	try {
		if (typeof localStorage !== "undefined" && locale) localStorage.setItem("dsh-tavern:locale", locale);
	} catch (_) {}
}

function resolveTavernLocaleUncached() {
	if (tavernLocaleOverride) return normalizeTavernLocale(tavernLocaleOverride);
	if (tavernLocaleService && typeof tavernLocaleService.getSnapshot === "function") {
		const snap = tavernLocaleService.getSnapshot();
		if (snap && snap.active) return normalizeTavernLocale(snap.active);
	}
	const cached = readCachedTavernLocale();
	if (cached) return normalizeTavernLocale(cached);
	if (typeof document !== "undefined" && document && document.documentElement && document.documentElement.lang) {
		return normalizeTavernLocale(document.documentElement.lang);
	}
	if (typeof navigator !== "undefined" && navigator && navigator.language) {
		return normalizeTavernLocale(navigator.language);
	}
	return "zh";
}

function getTavernLocale() {
	if (tavernResolvedLocaleCache !== null) return tavernResolvedLocaleCache;
	const resolved = resolveTavernLocaleUncached();
	if (tavernLocaleOverride || tavernLocaleService) tavernResolvedLocaleCache = resolved;
	return resolved;
}

function isTavernZh() {
	return getTavernLocale().startsWith("zh");
}

function getTavernLocaleTag() {
	return isTavernZh() ? "zh-CN" : "en-US";
}

function subscribeTavernLocale(listener) {
	if (typeof listener !== "function") return function () {};
	tavernLocaleListeners.add(listener);
	return function () { tavernLocaleListeners.delete(listener); };
}

function getTavernLocaleSnapshot() {
	return getTavernLocale();
}

function useTavernLocale() {
	if (typeof React !== "undefined" && React && typeof React.useSyncExternalStore === "function") {
		return React.useSyncExternalStore(subscribeTavernLocale, getTavernLocaleSnapshot, getTavernLocaleSnapshot);
	}
	return getTavernLocale();
}

function withTavernLocale(Component) {
	if (typeof Component !== "function") return Component;
	return function TavernLocaleBound(props) {
		useTavernLocale();
		return React.createElement(Component, props);
	};
}

function setTavernLocaleOverride(locale) {
	tavernLocaleOverride = locale ? String(locale) : null;
	notifyTavernLocaleListeners();
}

function attachTavernLocale(localeService) {
	const disposers = [];
	tavernLocaleService = localeService || null;
	if (localeService && typeof localeService.register === "function") {
		try {
			const disposeZh = localeService.register(TAVERN_LOCALE_NS, "zh", TAVERN_LOCALE_ZH);
			if (typeof disposeZh === "function") disposers.push(disposeZh);
		} catch (_) {}
		try {
			const nonEmptyEn = {};
			for (const key of Object.keys(TAVERN_LOCALE_EN)) {
				if (typeof TAVERN_LOCALE_EN[key] === "string" && TAVERN_LOCALE_EN[key].length > 0) {
					nonEmptyEn[key] = TAVERN_LOCALE_EN[key];
				}
			}
			const disposeEn = localeService.register(TAVERN_LOCALE_NS, "en", nonEmptyEn);
			if (typeof disposeEn === "function") disposers.push(disposeEn);
		} catch (_) {}
	}
	if (localeService && typeof localeService.getSnapshot === "function") {
		try {
			const snap = localeService.getSnapshot();
			if (snap && snap.active) writeCachedTavernLocale(normalizeTavernLocale(snap.active));
		} catch (_) {}
	}
	if (localeService && typeof localeService.subscribe === "function") {
		try {
			const unsub = localeService.subscribe(function () {
				try {
					const snap = localeService.getSnapshot();
					if (snap && snap.active) writeCachedTavernLocale(normalizeTavernLocale(snap.active));
				} catch (_) {}
				notifyTavernLocaleListeners();
			});
			if (typeof unsub === "function") disposers.push(unsub);
		} catch (_) {}
	}
	notifyTavernLocaleListeners();
	return function () {
		if (tavernLocaleService === localeService) tavernLocaleService = null;
		for (let i = disposers.length - 1; i >= 0; i--) {
			try { disposers[i](); } catch (_) {}
		}
		notifyTavernLocaleListeners();
	};
}

function interpolateTavernText(template, params) {
	const text = String(template);
	if (!params || typeof params !== "object") return text;
	return text.replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
		return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match;
	});
}

var tavernT = function tavernT(key, fallback, params) {
	let fb = fallback;
	let vars = params;
	if (fb !== null && typeof fb === "object") {
		vars = fb;
		fb = undefined;
	}
	const locale = getTavernLocale();
	let text;
	if (!locale.startsWith("zh")) {
		const translated = Object.prototype.hasOwnProperty.call(TAVERN_LOCALE_EN, key) ? TAVERN_LOCALE_EN[key] : "";
		if (typeof translated === "string" && translated.length > 0) text = translated;
	}
	if (text === undefined) {
		const zh = Object.prototype.hasOwnProperty.call(TAVERN_LOCALE_ZH, key) ? TAVERN_LOCALE_ZH[key] : undefined;
		if (typeof zh === "string" && zh.length > 0) text = zh;
		else if (typeof fb === "string") text = fb;
		else return undefined;
	}
	return interpolateTavernText(text, vars);
};

let tavernTextToKeyMap = null;
function tavernTranslateText(text) {
	if (typeof text !== "string" || !text) return text;
	if (!tavernTextToKeyMap) {
		tavernTextToKeyMap = new Map();
		for (const key of Object.keys(TAVERN_LOCALE_ZH)) {
			const val = TAVERN_LOCALE_ZH[key];
			if (typeof val === "string" && val && !tavernTextToKeyMap.has(val)) tavernTextToKeyMap.set(val, key);
		}
		for (const key of Object.keys(TAVERN_LOCALE_EN)) {
			const val = TAVERN_LOCALE_EN[key];
			if (typeof val === "string" && val && !tavernTextToKeyMap.has(val)) tavernTextToKeyMap.set(val, key);
		}
	}
	const key = tavernTextToKeyMap.get(text);
	if (!key) return text;
	const translated = tavernT(key);
	return translated !== undefined ? translated : text;
}

if (typeof globalThis !== "undefined") {
	globalThis.__dshTavernT = tavernT;
	globalThis.__dshTavernI18n = {
		namespace: TAVERN_LOCALE_NS,
		t: tavernT,
		translateText: tavernTranslateText,
		getLocale: getTavernLocale,
		getLocaleTag: getTavernLocaleTag,
		isZh: isTavernZh,
		subscribe: subscribeTavernLocale,
		useLocale: useTavernLocale,
		attach: attachTavernLocale,
		setOverride: setTavernLocaleOverride,
		zh: TAVERN_LOCALE_ZH,
		en: TAVERN_LOCALE_EN
	};
}
