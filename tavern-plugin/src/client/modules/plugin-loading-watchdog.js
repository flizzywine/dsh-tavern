const PLUGIN_LOADING_WATCHDOG_DEFAULT_TIMEOUT_MS = 15000;
const PLUGIN_LOADING_WATCHDOG_SELECTOR = "[data-plugin-loading]";
const PLUGIN_LOADING_WATCHDOG_ATTR = "data-dsh-tavern-plugin-watchdog";

// Lightweight recovery watchdog for DSH's plugin manager page (@deepseek-ai/dsh-client-ui-plugin-manager).
// When listBundles/listPlugins throws or stalls on cold load, the upstream page can stay permanently
// stuck on [data-plugin-loading] with its Refresh button disabled. If upstream later fixes this or
// removes [data-plugin-loading], this watchdog stays completely idle with zero side effects.
function createPluginLoadingWatchdog(options) {
	const settings = options || {};
	const doc = settings.document || (typeof document !== "undefined" ? document : null);
	const win = settings.window || (typeof window !== "undefined" ? window : null);
	const ObserverCtor = settings.MutationObserver || (win && win.MutationObserver) || (typeof MutationObserver !== "undefined" ? MutationObserver : null);
	const selector = typeof settings.selector === "string" && settings.selector ? settings.selector : PLUGIN_LOADING_WATCHDOG_SELECTOR;
	const rawTimeout = Number(settings.timeoutMs);
	const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : PLUGIN_LOADING_WATCHDOG_DEFAULT_TIMEOUT_MS;
	const schedule = typeof settings.schedule === "function"
		? settings.schedule
		: function (run, delay) { return (win || globalThis).setTimeout(run, delay); };
	const cancel = typeof settings.cancel === "function"
		? settings.cancel
		: function (id) { (win || globalThis).clearTimeout(id); };
	const reload = typeof settings.reload === "function"
		? settings.reload
		: function () {
			if (win && win.location && typeof win.location.reload === "function") win.location.reload();
		};
	const messageText = typeof settings.message === "string" && settings.message
		? settings.message
		: (globalThis.__dshTavernT?.("pluginLoadingWatchdog.stuckMessage") ?? "插件列表加载较慢或已卡住，可重新加载页面恢复。");
	const reloadLabel = typeof settings.reloadLabel === "string" && settings.reloadLabel
		? settings.reloadLabel
		: (globalThis.__dshTavernT?.("pluginLoadingWatchdog.reloadAction") ?? "重新加载页面");
	const dismissLabel = typeof settings.dismissLabel === "string" && settings.dismissLabel
		? settings.dismissLabel
		: (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭");

	let started = false;
	let watching = false;
	let dismissed = false;
	let timer = null;
	let observer = null;
	let banner = null;
	let onDomReady = null;

	function findLoadingNode() {
		if (!doc || typeof doc.querySelector !== "function") return null;
		try { return doc.querySelector(selector); }
		catch (_) { return null; }
	}

	function clearTimer() {
		if (timer !== null) {
			cancel(timer);
			timer = null;
		}
	}

	function removeBanner() {
		if (!banner) return;
		const node = banner;
		banner = null;
		try {
			if (typeof node.remove === "function") node.remove();
			else if (node.parentNode) node.parentNode.removeChild(node);
		} catch (_) {}
	}

	function showBanner() {
		if (!started || dismissed || banner || !doc) return;
		if (!findLoadingNode()) return;
		const host = doc.body || doc.documentElement;
		if (!host || typeof doc.createElement !== "function") return;

		const container = doc.createElement("div");
		container.className = "dsh-tavern-plugin-watchdog";
		container.setAttribute(PLUGIN_LOADING_WATCHDOG_ATTR, "true");
		container.setAttribute("role", "status");
		container.setAttribute("aria-live", "polite");

		const text = doc.createElement("span");
		text.className = "dsh-tavern-plugin-watchdog-text";
		text.textContent = messageText;

		const actions = doc.createElement("div");
		actions.className = "dsh-tavern-plugin-watchdog-actions";

		const reloadBtn = doc.createElement("button");
		reloadBtn.type = "button";
		reloadBtn.className = "dsh-tavern-plugin-watchdog-btn is-primary";
		reloadBtn.setAttribute("data-dsh-tavern-plugin-watchdog-action", "reload");
		reloadBtn.textContent = reloadLabel;
		reloadBtn.addEventListener("click", function () {
			try { reload(); } catch (_) {}
		});

		const dismissBtn = doc.createElement("button");
		dismissBtn.type = "button";
		dismissBtn.className = "dsh-tavern-plugin-watchdog-btn";
		dismissBtn.setAttribute("data-dsh-tavern-plugin-watchdog-action", "dismiss");
		dismissBtn.setAttribute("aria-label", dismissLabel);
		dismissBtn.textContent = dismissLabel;
		dismissBtn.addEventListener("click", function () {
			dismissed = true;
			clearTimer();
			removeBanner();
		});

		actions.appendChild(reloadBtn);
		actions.appendChild(dismissBtn);
		container.appendChild(text);
		container.appendChild(actions);
		host.appendChild(container);
		banner = container;
	}

	function isOwnMutation(records) {
		if (!banner || !Array.isArray(records) || records.length === 0) return false;
		for (let i = 0; i < records.length; i++) {
			const record = records[i];
			if (!record) return false;
			if (record.target === banner || (typeof banner.contains === "function" && banner.contains(record.target))) {
				continue;
			}
			const added = record.addedNodes ? Array.from(record.addedNodes) : [];
			const removed = record.removedNodes ? Array.from(record.removedNodes) : [];
			if (added.length === 0 && removed.length === 0) return false;
			const onlyBanner = added.every(function (n) { return n === banner; }) && removed.every(function (n) { return n === banner; });
			if (!onlyBanner) return false;
		}
		return true;
	}

	function sync() {
		if (!started) return;
		const active = Boolean(findLoadingNode());
		if (!active) {
			watching = false;
			dismissed = false;
			clearTimer();
			removeBanner();
			return;
		}
		if (dismissed) {
			clearTimer();
			removeBanner();
			return;
		}
		if (!watching) {
			watching = true;
			if (timer === null && !banner) {
				timer = schedule(function () {
					timer = null;
					if (!started || dismissed) return;
					if (findLoadingNode()) showBanner();
					else {
						watching = false;
						dismissed = false;
						removeBanner();
					}
				}, timeoutMs);
			}
		}
	}

	function attach() {
		const root = doc && (doc.body || doc.documentElement);
		if (!root) return;
		if (ObserverCtor && !observer) {
			observer = new ObserverCtor(function (records) {
				if (isOwnMutation(records)) return;
				sync();
			});
			observer.observe(root, { childList: true, subtree: true });
		}
		sync();
	}

	function stop() {
		started = false;
		watching = false;
		dismissed = false;
		clearTimer();
		removeBanner();
		if (observer) {
			try { observer.disconnect(); } catch (_) {}
			observer = null;
		}
		if (onDomReady && doc && typeof doc.removeEventListener === "function") {
			doc.removeEventListener("DOMContentLoaded", onDomReady);
			onDomReady = null;
		}
	}

	function start() {
		if (started) return stop;
		started = true;
		if (doc && (doc.body || doc.documentElement)) {
			attach();
		} else if (doc && typeof doc.addEventListener === "function") {
			onDomReady = function () {
				onDomReady = null;
				if (started) attach();
			};
			doc.addEventListener("DOMContentLoaded", onDomReady, { once: true });
		}
		return stop;
	}

	return Object.freeze({
		start: start,
		stop: stop,
		sync: sync,
		inspect: function () {
			return {
				started: started,
				watching: watching,
				dismissed: dismissed,
				visible: Boolean(banner),
				timerActive: timer !== null
			};
		}
	});
}
