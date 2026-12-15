// Clean-Room LittleWhiteBox iframe client-side API & inline snippet builder for DSH Tavern st-compat.
// Implements:
// - installLwbIframeClientApi: STscript / callGenerate / updateTemplateVariables / loadExternalPage / avatar CSS
// - buildLwbIframeInlineSnippet: self-contained inline script for iframe srcdoc injection

import { XIAOBAIX_HOST_SOURCE, escapeCssUrl } from "./lwb-shared.js";

const DEFAULT_COMMAND_TIMEOUT_MS = 180000;
const DEFAULT_GENERATE_TIMEOUT_MS = 300000;

const clientApiInstances = new WeakMap();

export function installLwbIframeClientApi(frameWin, options = {}) {
	const opts = options && typeof options === "object" ? options : {};
	if (!frameWin || typeof frameWin !== "object") {
		return {
			installed: false,
			uninstall() {},
			dispose() {},
		};
	}

	const existing = clientApiInstances.get(frameWin);
	if (existing && opts.reinstall !== true) {
		return existing;
	}
	if (existing && typeof existing.uninstall === "function") {
		try { existing.uninstall(); } catch (_) {}
	}

	const parentWin = opts.parent || frameWin.parent || null;
	const commandTimeoutMs = Number.isFinite(Number(opts.commandTimeoutMs))
		? Number(opts.commandTimeoutMs)
		: DEFAULT_COMMAND_TIMEOUT_MS;
	const generateTimeoutMs = Number.isFinite(Number(opts.generateTimeoutMs))
		? Number(opts.generateTimeoutMs)
		: DEFAULT_GENERATE_TIMEOUT_MS;

	let disposed = false;
	let reqSeq = 0;
	const pendingCommands = new Map();
	const pendingGenerates = new Map();
	const pendingWorldbook = new Map();
	let createdAvatarStyleEl = null;

	function nextId(prefix) {
		reqSeq++;
		return prefix + "_" + Date.now().toString(36) + "_" + reqSeq;
	}

	function postToParent(payload) {
		if (!parentWin || typeof parentWin.postMessage !== "function") {
			throw new Error("Parent window postMessage is not available");
		}
		parentWin.postMessage(payload, "*");
	}

	function STscript(command) {
		return new Promise((resolve, reject) => {
			if (disposed) {
				reject(new Error("Iframe bridge has been uninstalled"));
				return;
			}
			const id = nextId("xb_cmd");
			const timer = setTimeout(() => {
				if (pendingCommands.delete(id)) {
					reject(new Error("STscript command timed out after " + commandTimeoutMs + "ms"));
				}
			}, commandTimeoutMs);
			pendingCommands.set(id, { resolve, reject, timer });
			try {
				postToParent({ type: "runCommand", id, command: String(command ?? "") });
			} catch (err) {
				clearTimeout(timer);
				pendingCommands.delete(id);
				reject(err);
			}
		});
	}
	STscript.__dshLwbMock = true;

	function callGenerate(rawOptions = {}) {
		return new Promise((resolve, reject) => {
			if (disposed) {
				reject(new Error("Iframe bridge has been uninstalled"));
				return;
			}
			const genOpts = rawOptions && typeof rawOptions === "object"
				? Object.assign({}, rawOptions)
				: { prompt: String(rawOptions ?? "") };
			const id = nextId("xb_gen");

			let onStart = typeof genOpts.onStart === "function" ? genOpts.onStart : null;
			let onChunk = typeof genOpts.onChunk === "function" ? genOpts.onChunk : null;
			let onComplete = typeof genOpts.onComplete === "function" ? genOpts.onComplete : null;
			let onError = typeof genOpts.onError === "function" ? genOpts.onError : null;
			let streaming = Boolean(genOpts.streaming || genOpts.stream || genOpts.should_stream);

			if (genOpts.streaming && typeof genOpts.streaming === "object") {
				if (typeof genOpts.streaming.onStart === "function") onStart = genOpts.streaming.onStart;
				if (typeof genOpts.streaming.onChunk === "function") onChunk = genOpts.streaming.onChunk;
				if (typeof genOpts.streaming.onComplete === "function") onComplete = genOpts.streaming.onComplete;
				if (typeof genOpts.streaming.onError === "function") onError = genOpts.streaming.onError;
				streaming = true;
			}

			const serializableOpts = {};
			for (const [k, v] of Object.entries(genOpts)) {
				if (typeof v === "function") continue;
				if (k === "streaming") continue;
				serializableOpts[k] = v;
			}
			if (streaming) serializableOpts.streaming = true;

			const timer = setTimeout(() => {
				if (pendingGenerates.delete(id)) {
					const err = new Error("callGenerate timed out after " + generateTimeoutMs + "ms");
					if (onError) {
						try { onError(err); } catch (_) {}
					}
					reject(err);
				}
			}, generateTimeoutMs);

			pendingGenerates.set(id, {
				resolve,
				reject,
				timer,
				onStart,
				onChunk,
				onComplete,
				onError,
			});

			try {
				postToParent({ type: "generateRequest", id, options: serializableOpts });
			} catch (err) {
				clearTimeout(timer);
				pendingGenerates.delete(id);
				reject(err);
			}
		});
	}
	callGenerate.__dshLwbMock = true;

	function applyAvatarCss(urls) {
		const userUrl = urls && urls.user ? String(urls.user) : "";
		const charUrl = urls && urls.char ? String(urls.char) : "";
		const userCssVal = userUrl ? 'url("' + escapeCssUrl(userUrl) + '")' : "none";
		const charCssVal = charUrl ? 'url("' + escapeCssUrl(charUrl) + '")' : "none";

		const doc = frameWin.document;
		if (!doc) return;

		if (doc.documentElement && doc.documentElement.style && typeof doc.documentElement.style.setProperty === "function") {
			doc.documentElement.style.setProperty("--xb-user-avatar", userCssVal);
			doc.documentElement.style.setProperty("--xb-char-avatar", charCssVal);
		}

		if (typeof doc.createElement === "function") {
			let styleEl = typeof doc.getElementById === "function" ? doc.getElementById("xb-avatar-style") : null;
			if (!styleEl) {
				styleEl = doc.createElement("style");
				styleEl.id = "xb-avatar-style";
				const parentNode = doc.head || doc.documentElement || doc.body;
				if (parentNode && typeof parentNode.appendChild === "function") {
					parentNode.appendChild(styleEl);
					createdAvatarStyleEl = styleEl;
				}
			}
			styleEl.textContent = [
				":root {",
				"  --xb-user-avatar: " + userCssVal + ";",
				"  --xb-char-avatar: " + charCssVal + ";",
				"}",
				".xb-avatar { background-size: cover; background-position: center; background-repeat: no-repeat; }",
				".xb-user-avatar { background-image: var(--xb-user-avatar); }",
				".xb-char-avatar { background-image: var(--xb-char-avatar); }",
			].join("\n");
		}
	}

	function updateTemplateVariables(vars) {
		if (!vars || typeof vars !== "object") return 0;
		const doc = frameWin.document;
		let updatedCount = 0;

		if (doc && typeof doc.querySelectorAll === "function") {
			const nodes = doc.querySelectorAll("[data-xiaobaix-var]");
			for (let i = 0; i < nodes.length; i++) {
				const node = nodes[i];
				if (!node) continue;
				const varName = typeof node.getAttribute === "function"
					? node.getAttribute("data-xiaobaix-var")
					: (node.dataset && node.dataset.xiaobaixVar);
				if (varName && Object.prototype.hasOwnProperty.call(vars, varName)) {
					const val = vars[varName];
					node.textContent = val === undefined || val === null ? "" : String(val);
					updatedCount++;
				}
			}
		}

		if (typeof frameWin.dispatchEvent === "function") {
			const EventCtor = frameWin.Event || (typeof Event !== "undefined" ? Event : null);
			const ev = EventCtor ? new EventCtor("contentUpdated") : { type: "contentUpdated" };
			try { frameWin.dispatchEvent(ev); } catch (_) {}
		}
		return updatedCount;
	}
	updateTemplateVariables.__dshLwbMock = true;

	async function loadExternalPage(url, mountId, loadOpts = {}) {
		if (!url) throw new Error("loadExternalPage requires a URL");
		const fetchFn = opts.fetch || frameWin.fetch || (typeof fetch === "function" ? fetch : null);
		if (typeof fetchFn !== "function") {
			throw new Error("fetch is not available for loadExternalPage");
		}
		const res = await fetchFn(String(url), loadOpts.fetchOptions);
		if (!res || (res.ok === false)) {
			throw new Error("Failed to load external page (" + (res ? res.status : "network error") + "): " + url);
		}
		const rawHtml = await res.text();
		const snippet = loadOpts.injectBridge === false ? "" : buildLwbIframeInlineSnippet({ wrapScriptTag: true });
		let preparedHtml = rawHtml;
		if (snippet) {
			if (/<\/head>/i.test(preparedHtml)) {
				preparedHtml = preparedHtml.replace(/<\/head>/i, snippet + "</head>");
			} else if (/<head[^>]*>/i.test(preparedHtml)) {
				preparedHtml = preparedHtml.replace(/<head([^>]*)>/i, "<head$1>" + snippet);
			} else {
				preparedHtml = snippet + preparedHtml;
			}
		}

		const doc = frameWin.document;
		if (!doc) return preparedHtml;
		const mountEl = typeof mountId === "string"
			? (typeof doc.getElementById === "function" ? doc.getElementById(mountId) : null)
			: mountId;
		if (!mountEl) {
			throw new Error("Mount target not found: " + String(mountId));
		}

		if (loadOpts.mode === "inline") {
			mountEl.innerHTML = preparedHtml;
			return mountEl;
		}

		const subIframe = doc.createElement("iframe");
		if (subIframe.classList && typeof subIframe.classList.add === "function") {
			subIframe.classList.add("xiaobaix-iframe");
		} else {
			subIframe.className = "xiaobaix-iframe";
		}
		subIframe.srcdoc = preparedHtml;
		if (loadOpts.sandbox !== undefined) {
			subIframe.setAttribute?.("sandbox", String(loadOpts.sandbox));
		}
		if (loadOpts.append !== true) {
			mountEl.innerHTML = "";
		}
		mountEl.appendChild(subIframe);
		return subIframe;
	}
	loadExternalPage.__dshLwbMock = true;

	function measureHeight() {
		const doc = frameWin.document;
		if (!doc) return 0;
		const body = doc.body;
		const html = doc.documentElement;
		return Math.max(
			body ? (body.scrollHeight || body.offsetHeight || 0) : 0,
			html ? (html.scrollHeight || html.offsetHeight || 0) : 0
		);
	}

	function onFrameMessage(event) {
		if (disposed || !event) return;
		const data = event.data;
		if (!data || typeof data !== "object") return;

		if (data.type === "VARIABLE_UPDATE") {
			const vars = data.variables || data.vars || data;
			updateTemplateVariables(vars);
			return;
		}

		if (data.source !== XIAOBAIX_HOST_SOURCE) return;

		if (data.type === "commandResult" || data.type === "commandError") {
			const pending = pendingCommands.get(data.id);
			if (!pending) return;
			pendingCommands.delete(data.id);
			clearTimeout(pending.timer);
			if (data.type === "commandResult") pending.resolve(data.result);
			else pending.reject(new Error(data.error || "Command failed"));
			return;
		}

		if (
			data.type === "generateStreamStart" ||
			data.type === "generateStreamChunk" ||
			data.type === "generateStreamComplete" ||
			data.type === "generateStreamError" ||
			data.type === "generateResult" ||
			data.type === "generateError"
		) {
			const pending = pendingGenerates.get(data.id);
			if (!pending) return;
			if (data.type === "generateStreamStart") {
				if (pending.onStart) {
					try { pending.onStart({ id: data.id }); } catch (_) {}
				}
				return;
			}
			if (data.type === "generateStreamChunk") {
				if (pending.onChunk) {
					try { pending.onChunk(data.chunk, data.accumulated); } catch (_) {}
				}
				return;
			}
			pendingGenerates.delete(data.id);
			clearTimeout(pending.timer);
			if (data.type === "generateStreamComplete" || data.type === "generateResult") {
				if (pending.onComplete) {
					try { pending.onComplete(data.result); } catch (_) {}
				}
				pending.resolve(data.result);
			} else {
				const err = new Error(data.error || "Generation failed");
				if (pending.onError) {
					try { pending.onError(err); } catch (_) {}
				}
				pending.reject(err);
			}
			return;
		}

		if (data.type === "worldbookResult" || data.type === "worldbookError") {
			const pending = pendingWorldbook.get(data.id);
			if (!pending) return;
			pendingWorldbook.delete(data.id);
			clearTimeout(pending.timer);
			if (data.type === "worldbookResult") pending.resolve(data.result);
			else pending.reject(new Error(data.error || "Worldbook request failed"));
			return;
		}

		if (data.type === "avatars") {
			applyAvatarCss(data.urls || {});
			return;
		}

		if (data.type === "probe") {
			try {
				postToParent({ height: measureHeight(), force: true });
			} catch (_) {}
		}
	}

	if (typeof frameWin.addEventListener === "function") {
		frameWin.addEventListener("message", onFrameMessage);
	}

	frameWin.STscript = STscript;
	frameWin.stscript = STscript;
	frameWin.callGenerate = callGenerate;
	frameWin.CallGenerate = callGenerate;
	frameWin.__xb_callGenerate_loaded = true;
	frameWin.updateTemplateVariables = updateTemplateVariables;
	frameWin.loadExternalPage = loadExternalPage;

	if (opts.requestAvatars !== false && parentWin && typeof parentWin.postMessage === "function") {
		try { postToParent({ type: "getAvatars" }); } catch (_) {}
	}
	if (opts.sendReady === true && parentWin && typeof parentWin.postMessage === "function") {
		try { postToParent({ type: "iframe-ready" }); } catch (_) {}
	}

	function uninstall() {
		if (disposed) return;
		disposed = true;
		if (typeof frameWin.removeEventListener === "function") {
			try { frameWin.removeEventListener("message", onFrameMessage); } catch (_) {}
		}
		for (const pending of pendingCommands.values()) {
			clearTimeout(pending.timer);
		}
		pendingCommands.clear();
		for (const pending of pendingGenerates.values()) {
			clearTimeout(pending.timer);
		}
		pendingGenerates.clear();
		for (const pending of pendingWorldbook.values()) {
			clearTimeout(pending.timer);
		}
		pendingWorldbook.clear();

		if (createdAvatarStyleEl && createdAvatarStyleEl.parentNode && typeof createdAvatarStyleEl.parentNode.removeChild === "function") {
			try { createdAvatarStyleEl.parentNode.removeChild(createdAvatarStyleEl); } catch (_) {}
			createdAvatarStyleEl = null;
		}

		if (frameWin.STscript === STscript) delete frameWin.STscript;
		if (frameWin.stscript === STscript) delete frameWin.stscript;
		if (frameWin.callGenerate === callGenerate) delete frameWin.callGenerate;
		if (frameWin.CallGenerate === callGenerate) delete frameWin.CallGenerate;
		if (frameWin.__xb_callGenerate_loaded === true) delete frameWin.__xb_callGenerate_loaded;
		if (frameWin.updateTemplateVariables === updateTemplateVariables) delete frameWin.updateTemplateVariables;
		if (frameWin.loadExternalPage === loadExternalPage) delete frameWin.loadExternalPage;

		if (clientApiInstances.get(frameWin) === controller) {
			clientApiInstances.delete(frameWin);
		}
	}

	const controller = {
		__dshLwbMock: true,
		installed: true,
		STscript,
		callGenerate,
		updateTemplateVariables,
		loadExternalPage,
		applyAvatarCss,
		uninstall,
		dispose: uninstall,
	};

	clientApiInstances.set(frameWin, controller);
	return controller;
}

// ============================================================================
// Self-contained inline snippet builder for iframe srcdoc injection
// ============================================================================

export function buildLwbIframeInlineSnippet(options = {}) {
	const opts = options && typeof options === "object" ? options : {};
	const commandTimeoutMs = Number.isFinite(Number(opts.commandTimeoutMs))
		? Number(opts.commandTimeoutMs)
		: DEFAULT_COMMAND_TIMEOUT_MS;
	const generateTimeoutMs = Number.isFinite(Number(opts.generateTimeoutMs))
		? Number(opts.generateTimeoutMs)
		: DEFAULT_GENERATE_TIMEOUT_MS;
	const requestAvatars = opts.requestAvatars !== false;
	const sendReady = opts.sendReady !== false;

	const jsBody = `(function () {
  if (window.__xb_callGenerate_loaded && window.STscript && window.updateTemplateVariables) return;
  var HOST_SOURCE = ${JSON.stringify(XIAOBAIX_HOST_SOURCE)};
  var CMD_TIMEOUT = ${commandTimeoutMs};
  var GEN_TIMEOUT = ${generateTimeoutMs};
  var seq = 0;
  var pendingCmd = Object.create(null);
  var pendingGen = Object.create(null);

  function nextId(prefix) {
    seq += 1;
    return prefix + "_" + Date.now().toString(36) + "_" + seq;
  }

  function postParent(msg) {
    if (!window.parent || typeof window.parent.postMessage !== "function") {
      throw new Error("Parent window postMessage is unavailable");
    }
    window.parent.postMessage(msg, "*");
  }

  function escapeUrl(url) {
    return String(url || "").replace(/\\\\/g, "\\\\\\\\").replace(/"/g, '\\\\"').replace(/\\r|\\n/g, "");
  }

  function applyAvatarCss(urls) {
    var u = urls && urls.user ? String(urls.user) : "";
    var c = urls && urls.char ? String(urls.char) : "";
    var uVal = u ? 'url("' + escapeUrl(u) + '")' : "none";
    var cVal = c ? 'url("' + escapeUrl(c) + '")' : "none";
    if (document.documentElement && document.documentElement.style) {
      document.documentElement.style.setProperty("--xb-user-avatar", uVal);
      document.documentElement.style.setProperty("--xb-char-avatar", cVal);
    }
    var styleEl = document.getElementById("xb-avatar-style");
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "xb-avatar-style";
      (document.head || document.documentElement || document.body).appendChild(styleEl);
    }
    styleEl.textContent =
      ":root { --xb-user-avatar: " + uVal + "; --xb-char-avatar: " + cVal + "; }\\n" +
      ".xb-avatar { background-size: cover; background-position: center; background-repeat: no-repeat; }\\n" +
      ".xb-user-avatar { background-image: var(--xb-user-avatar); }\\n" +
      ".xb-char-avatar { background-image: var(--xb-char-avatar); }";
  }

  function STscript(command) {
    return new Promise(function (resolve, reject) {
      var id = nextId("xb_cmd");
      var timer = setTimeout(function () {
        if (pendingCmd[id]) {
          delete pendingCmd[id];
          reject(new Error("STscript command timed out"));
        }
      }, CMD_TIMEOUT);
      pendingCmd[id] = { resolve: resolve, reject: reject, timer: timer };
      try {
        postParent({ type: "runCommand", id: id, command: String(command == null ? "" : command) });
      } catch (err) {
        clearTimeout(timer);
        delete pendingCmd[id];
        reject(err);
      }
    });
  }

  function callGenerate(rawOpts) {
    return new Promise(function (resolve, reject) {
      var o = rawOpts && typeof rawOpts === "object" ? Object.assign({}, rawOpts) : { prompt: String(rawOpts == null ? "" : rawOpts) };
      var id = nextId("xb_gen");
      var onStart = typeof o.onStart === "function" ? o.onStart : null;
      var onChunk = typeof o.onChunk === "function" ? o.onChunk : null;
      var onComplete = typeof o.onComplete === "function" ? o.onComplete : null;
      var onError = typeof o.onError === "function" ? o.onError : null;
      var streaming = Boolean(o.streaming || o.stream || o.should_stream);
      if (o.streaming && typeof o.streaming === "object") {
        if (typeof o.streaming.onStart === "function") onStart = o.streaming.onStart;
        if (typeof o.streaming.onChunk === "function") onChunk = o.streaming.onChunk;
        if (typeof o.streaming.onComplete === "function") onComplete = o.streaming.onComplete;
        if (typeof o.streaming.onError === "function") onError = o.streaming.onError;
        streaming = true;
      }
      var clean = {};
      var keys = Object.keys(o);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k === "streaming" || typeof o[k] === "function") continue;
        clean[k] = o[k];
      }
      if (streaming) clean.streaming = true;
      var timer = setTimeout(function () {
        if (pendingGen[id]) {
          delete pendingGen[id];
          var err = new Error("callGenerate timed out");
          if (onError) { try { onError(err); } catch (_) {} }
          reject(err);
        }
      }, GEN_TIMEOUT);
      pendingGen[id] = { resolve: resolve, reject: reject, timer: timer, onStart: onStart, onChunk: onChunk, onComplete: onComplete, onError: onError };
      try {
        postParent({ type: "generateRequest", id: id, options: clean });
      } catch (err) {
        clearTimeout(timer);
        delete pendingGen[id];
        reject(err);
      }
    });
  }

  function updateTemplateVariables(vars) {
    if (!vars || typeof vars !== "object") return 0;
    var count = 0;
    var nodes = document.querySelectorAll("[data-xiaobaix-var]");
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute("data-xiaobaix-var");
      if (key && Object.prototype.hasOwnProperty.call(vars, key)) {
        var val = vars[key];
        nodes[i].textContent = val == null ? "" : String(val);
        count += 1;
      }
    }
    try { window.dispatchEvent(new Event("contentUpdated")); } catch (_) {}
    return count;
  }

  function loadExternalPage(url, mountId, loadOpts) {
    var cfg = loadOpts && typeof loadOpts === "object" ? loadOpts : {};
    return fetch(String(url), cfg.fetchOptions).then(function (res) {
      if (!res.ok) throw new Error("Failed to load external page: " + res.status);
      return res.text();
    }).then(function (html) {
      var mountEl = typeof mountId === "string" ? document.getElementById(mountId) : mountId;
      if (!mountEl) throw new Error("Mount target not found: " + String(mountId));
      if (cfg.mode === "inline") {
        mountEl.innerHTML = html;
        return mountEl;
      }
      var frame = document.createElement("iframe");
      frame.className = "xiaobaix-iframe";
      frame.srcdoc = html;
      if (cfg.append !== true) mountEl.innerHTML = "";
      mountEl.appendChild(frame);
      return frame;
    });
  }

  window.addEventListener("message", function (event) {
    var d = event && event.data;
    if (!d || typeof d !== "object") return;
    if (d.type === "VARIABLE_UPDATE") {
      updateTemplateVariables(d.variables || d.vars || d);
      return;
    }
    if (d.source !== HOST_SOURCE) return;
    if (d.type === "commandResult" || d.type === "commandError") {
      var c = pendingCmd[d.id];
      if (!c) return;
      delete pendingCmd[d.id];
      clearTimeout(c.timer);
      if (d.type === "commandResult") c.resolve(d.result);
      else c.reject(new Error(d.error || "Command failed"));
      return;
    }
    if (d.type === "generateStreamStart" || d.type === "generateStreamChunk" || d.type === "generateStreamComplete" || d.type === "generateStreamError" || d.type === "generateResult" || d.type === "generateError") {
      var g = pendingGen[d.id];
      if (!g) return;
      if (d.type === "generateStreamStart") { if (g.onStart) try { g.onStart({ id: d.id }); } catch (_) {} return; }
      if (d.type === "generateStreamChunk") { if (g.onChunk) try { g.onChunk(d.chunk, d.accumulated); } catch (_) {} return; }
      delete pendingGen[d.id];
      clearTimeout(g.timer);
      if (d.type === "generateStreamComplete" || d.type === "generateResult") {
        if (g.onComplete) try { g.onComplete(d.result); } catch (_) {}
        g.resolve(d.result);
      } else {
        var err = new Error(d.error || "Generation failed");
        if (g.onError) try { g.onError(err); } catch (_) {}
        g.reject(err);
      }
      return;
    }
    if (d.type === "avatars") {
      applyAvatarCss(d.urls || {});
      return;
    }
    if (d.type === "probe") {
      var h = Math.max(
        document.body ? (document.body.scrollHeight || document.body.offsetHeight || 0) : 0,
        document.documentElement ? (document.documentElement.scrollHeight || document.documentElement.offsetHeight || 0) : 0
      );
      try { postParent({ height: h, force: true }); } catch (_) {}
    }
  });

  window.STscript = STscript;
  window.stscript = STscript;
  window.callGenerate = callGenerate;
  window.CallGenerate = callGenerate;
  window.__xb_callGenerate_loaded = true;
  window.updateTemplateVariables = updateTemplateVariables;
  window.loadExternalPage = loadExternalPage;
  ${requestAvatars ? 'try { postParent({ type: "getAvatars" }); } catch (_) {}' : ""}
  ${sendReady ? 'try { postParent({ type: "iframe-ready" }); } catch (_) {}' : ""}
})();`;

	if (opts.wrapScriptTag === false) {
		return jsBody;
	}
	return "<script>\n" + jsBody + "\n</script>";
}
