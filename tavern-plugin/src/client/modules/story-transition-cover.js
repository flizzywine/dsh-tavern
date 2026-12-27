// 独立于宿主 conversation.chat.flow 的顶层即时故事过渡遮罩。
// 点击会话瞬间即可挂载到 document.body，遮住旧会话并按需冻结或起播原版
// .dsh-tavern-story-loading / .dsh-story-vignette 加载动画；待目标会话离开
// settling 且正文/降级视图就绪后平滑淡出。
function isPrimarySessionSettled(host, sessionId) {
	if (!host || !host.document || !sessionId) return null;
	const nodes = host.document.querySelectorAll("[data-conversation-session]");
	const primary = [];
	const viewport = host.visualViewport;
	const left = viewport?.offsetLeft || 0;
	const top = viewport?.offsetTop || 0;
	const width = viewport?.width || host.innerWidth || 0;
	const height = viewport?.height || host.innerHeight || 0;
	function visible(node) {
		if (!node || !node.getClientRects || !node.getClientRects().length) return false;
		if (node.closest && node.closest("[hidden], [inert], [aria-hidden=true]")) return false;
		if (typeof node.checkVisibility === "function") {
			if (node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) === false) return false;
		}
		if (!width || !height || typeof node.getBoundingClientRect !== "function") return true;
		const rect = node.getBoundingClientRect();
		return rect.width > 0 && rect.height > 0 &&
			rect.right > left && rect.bottom > top &&
			rect.left < left + width && rect.top < top + height;
	}
	for (let i = 0; i < nodes.length; i++) {
		const node = nodes[i];
		if (node.closest && node.closest('[data-conversation-variant="embedded"], [class*="_embeddedBody"], .embeddedBody')) continue;
		if (!visible(node)) continue;
		const scrolls = node.querySelectorAll ? node.querySelectorAll("[data-conversation-scroll]") : [];
		const visibleScrolls = [];
		for (let j = 0; j < scrolls.length; j++) {
			const scroll = scrolls[j];
			if ((!scroll.closest || scroll.closest("[data-conversation-session]") === node) && visible(scroll)) {
				visibleScrolls.push(scroll);
			}
		}
		if (visibleScrolls.length) primary.push({ node, scrolls: visibleScrolls });
	}
	if (primary.length !== 1) return null;
	const target = primary[0].node;
	if (target.getAttribute("data-conversation-session") !== sessionId) return null;
	const phase = target.getAttribute("data-content-phase") || "";
	if (phase === "settling") return null;
	return { node: target, scrolls: primary[0].scrolls, phase };
}

function createStoryTransitionCover(host) {
	const RECENT_COVER_TTL_MS = 15000;
	const HERO_SETTLE_GRACE_MS = 1800;
	let serial = 0;
	let active = null;
	let recent = null;
	const failedCovers = new Set();
	const fallbackScenes = ["rain", "fire", "snow", "lake"];

	function emit() {
		try {
			if (host && typeof host.dispatchEvent === "function" && typeof host.Event === "function") {
				host.dispatchEvent(new host.Event("dsh-story-transition-change"));
			}
		} catch (_) {}
	}

	function noteSession(sessionId) {
		const id = String(sessionId || "");
		if (id && recent && recent.sessionId !== id) {
			recent = null;
			emit();
		}
	}

	if (host && typeof host.addEventListener === "function") {
		host.addEventListener("dsh-tavern-session-changed", event => {
			noteSession(event?.detail?.sessionId);
		});
	}

	function reducedMotion() {
		try {
			if (host?.document?.documentElement?.dataset?.dshMotion === "reduced") return true;
			return Boolean(host?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
		} catch (_) {
			return false;
		}
	}

	function clearTimers(entry) {
		if (!entry) return;
		if (entry.elapsedFrame) {
			try { host.cancelAnimationFrame(entry.elapsedFrame); } catch (_) {}
			entry.elapsedFrame = 0;
		}
		if (entry.elapsedTimer) {
			try { host.clearTimeout(entry.elapsedTimer); } catch (_) {}
			entry.elapsedTimer = 0;
		}
		if (entry.pollTimer) {
			try { host.clearTimeout(entry.pollTimer); } catch (_) {}
			entry.pollTimer = 0;
		}
		if (entry.departTimer) {
			try { host.clearTimeout(entry.departTimer); } catch (_) {}
			entry.departTimer = 0;
		}
		if (entry.maxTimer) {
			try { host.clearTimeout(entry.maxTimer); } catch (_) {}
			entry.maxTimer = 0;
		}
	}

	function teardown(entry, options = {}) {
		if (!entry) return;
		clearTimers(entry);
		if (entry.el) {
			if (entry.onAnimEnd) entry.el.removeEventListener("animationend", entry.onAnimEnd);
			if (entry.onTransEnd) entry.el.removeEventListener("transitionend", entry.onTransEnd);
			try { entry.el.remove(); } catch (_) {}
		}
		entry.onAnimEnd = null;
		entry.onTransEnd = null;
		if (active === entry) {
			if (options.recordRecent !== false && entry.shown) {
				recent = { sessionId: entry.sessionId, token: entry.token, at: Date.now() };
			}
			active = null;
			emit();
		}
	}

	function armElapsed(entry) {
		if (active !== entry || entry.elapsed || entry.elapsedFrame || entry.elapsedTimer) return;
		if (entry.kind !== "story" || reducedMotion()) {
			entry.elapsed = true;
			return;
		}
		const startTimer = () => {
			entry.elapsedFrame = 0;
			if (active !== entry || entry.held || entry.phase !== "show") return;
			entry.elapsedTimer = host.setTimeout(() => {
				entry.elapsedTimer = 0;
				if (active !== entry) return;
				entry.elapsed = true;
				maybeDepart(entry);
			}, 360);
		};
		if (typeof host.requestAnimationFrame === "function") {
			entry.elapsedFrame = host.requestAnimationFrame(startTimer);
		} else {
			startTimer();
		}
	}

	function maybeDepart(entry) {
		if (active !== entry || entry.held || !entry.targetReady || !entry.elapsed || entry.phase !== "show") return;
		if (entry.pollTimer) {
			host.clearTimeout(entry.pollTimer);
			entry.pollTimer = 0;
		}
		if (reducedMotion()) {
			teardown(entry);
			return;
		}
		entry.phase = "leave";
		entry.el.setAttribute("data-story-phase", "leave");
		entry.el.removeAttribute("role");
		entry.el.setAttribute("aria-hidden", "true");
		const finishLeave = () => {
			if (active === entry) teardown(entry);
		};
		if (entry.kind === "plain") {
			entry.onTransEnd = event => {
				if (event && event.target === entry.el && event.propertyName === "opacity") finishLeave();
			};
			entry.el.addEventListener("transitionend", entry.onTransEnd);
		} else {
			entry.onAnimEnd = event => {
				if (event && event.target === entry.el && event.animationName === "dsh-story-depart") finishLeave();
			};
			entry.el.addEventListener("animationend", entry.onAnimEnd);
		}
		entry.departTimer = host.setTimeout(finishLeave, 400);
		emit();
	}

	function markTargetReady(entry) {
		if (active !== entry || entry.targetReady) return;
		entry.targetReady = true;
		if (entry.labelEl) entry.labelEl.style.opacity = "0";
		maybeDepart(entry);
	}

	function hasStoryDomReady(scrolls, sessionId) {
		const fallbackSelector = '[data-story-fallback-session="' + String(sessionId).replace(/"/g, '\\"') + '"]';
		for (let i = 0; i < scrolls.length; i++) {
			const scroll = scrolls[i];
			if (!scroll.querySelector) continue;
			if (scroll.querySelector(".dsh-tavern-story-body, .dsh-tavern-story-empty, .dsh-tavern-story-error, " + fallbackSelector)) {
				return true;
			}
		}
		return false;
	}

	function hasStoryLoadingOrTranscript(scrolls) {
		for (let i = 0; i < scrolls.length; i++) {
			const scroll = scrolls[i];
			if (!scroll.querySelector) continue;
			if (scroll.querySelector("[data-story-phase], [data-story-transcript]")) return true;
		}
		return false;
	}

	function schedulePoll(entry) {
		if (active !== entry || entry.targetReady || entry.phase !== "show") return;
		entry.pollTimer = host.setTimeout(() => {
			entry.pollTimer = 0;
			if (active !== entry || entry.targetReady || entry.phase !== "show") return;
			const settled = isPrimarySessionSettled(host, entry.sessionId);
			if (settled) {
				if (entry.kind === "plain" || entry.contentReady || hasStoryDomReady(settled.scrolls, entry.sessionId)) {
					entry.heroSince = 0;
					markTargetReady(entry);
					return;
				}
				if (settled.phase === "hero" && !entry.held && !hasStoryLoadingOrTranscript(settled.scrolls)) {
					if (!entry.heroSince) entry.heroSince = Date.now();
					if (Date.now() - entry.heroSince >= HERO_SETTLE_GRACE_MS) {
						markTargetReady(entry);
						return;
					}
				} else {
					entry.heroSince = 0;
				}
			} else {
				entry.heroSince = 0;
			}
			schedulePoll(entry);
		}, 50);
	}

	function matches(sessionId, token) {
		if (!active) return false;
		if (sessionId !== undefined && active.sessionId !== String(sessionId || "")) return false;
		if (token !== undefined && active.token !== token) return false;
		return true;
	}

	function begin(sessionId, options = {}) {
		const id = String(sessionId || "");
		const doc = host?.document;
		if (!id || !doc || !doc.body || typeof doc.createElement !== "function") return 0;
		if (active) teardown(active, { recordRecent: false });
		recent = null;
		const token = ++serial;
		const kind = options.kind === "plain" ? "plain" : "story";
		const held = options.held === true;
		const maxWaitMs = Number.isFinite(options.maxWaitMs) && options.maxWaitMs > 0 ? options.maxWaitMs : 9000;
		const el = doc.createElement("div");
		el.className = "dsh-tavern-story-switch-cover dsh-tavern-story-loading";
		el.setAttribute("data-story-switch-cover", "true");
		el.setAttribute("data-story-session", id);
		el.setAttribute("data-story-kind", kind);
		el.setAttribute("data-story-phase", "show");
		el.setAttribute("role", "status");
		if (held) el.setAttribute("data-story-held", "");

		let labelEl = null;
		if (kind === "story") {
			const meta = typeof tavernSessionModes !== "undefined" && tavernSessionModes?.stories?.get?.(id);
			const rawCardPath = options.cardPath || meta?.cardPath || "";
			const rawCoverUrl = rawCardPath && typeof tavernCardImageUrl === "function" ? tavernCardImageUrl(rawCardPath) : "";
			const coverUrl = rawCoverUrl && !failedCovers.has(rawCoverUrl) ? rawCoverUrl : "";
			const fallbackScene = fallbackScenes[Math.floor(Math.random() * fallbackScenes.length)];
			const vignette = doc.createElement("div");
			vignette.className = "dsh-story-vignette";
			vignette.setAttribute("data-scene", coverUrl ? "cover" : fallbackScene);
			vignette.setAttribute("aria-hidden", "true");
			const img = doc.createElement("img");
			img.alt = "";
			img.decoding = "async";
			img.src = coverUrl || ("/api/dsh-tavern/client-assets/story-loading/" + fallbackScene + ".webp");
			if (coverUrl) {
				img.onerror = () => {
					img.onerror = null;
					failedCovers.add(coverUrl);
					vignette.setAttribute("data-scene", fallbackScene);
					img.src = "/api/dsh-tavern/client-assets/story-loading/" + fallbackScene + ".webp";
				};
			}
			vignette.appendChild(img);
			el.appendChild(vignette);
			const title = String(options.title || meta?.title || "").trim();
			if (title) {
				const strong = doc.createElement("strong");
				strong.textContent = title;
				el.appendChild(strong);
			}
			labelEl = doc.createElement("span");
			labelEl.textContent = globalThis.__dshTavernT?.("storyTranscriptList.0bd4a0aa") ?? "正在读取故事…";
			el.appendChild(labelEl);
		}

		doc.body.appendChild(el);
		const entry = active = {
			token,
			sessionId: id,
			kind,
			held,
			shown: !held,
			heroSince: 0,
			phase: "show",
			elapsed: false,
			contentReady: false,
			targetReady: false,
			el,
			labelEl,
			elapsedFrame: 0,
			elapsedTimer: 0,
			pollTimer: 0,
			departTimer: 0,
			maxTimer: 0,
			onAnimEnd: null,
			onTransEnd: null,
		};
		entry.maxTimer = host.setTimeout(() => {
			if (active === entry) teardown(entry);
		}, maxWaitMs);
		if (!held) armElapsed(entry);
		schedulePoll(entry);
		emit();
		return token;
	}

	function releaseHold(sessionId, token) {
		if (!matches(sessionId, token)) return false;
		const entry = active;
		if (!entry.held) return true;
		entry.held = false;
		entry.shown = true;
		entry.heroSince = 0;
		entry.el.removeAttribute("data-story-held");
		armElapsed(entry);
		maybeDepart(entry);
		emit();
		return true;
	}

	function isVisible(sessionId, token) {
		if (!matches(sessionId, token)) return false;
		const el = active.el;
		if (!el || !el.isConnected || !el.getClientRects || !el.getClientRects().length) return false;
		if (typeof el.checkVisibility === "function") {
			if (el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) === false) return false;
		}
		if (typeof el.getBoundingClientRect !== "function") return true;
		const rect = el.getBoundingClientRect();
		const width = host.visualViewport?.width || host.innerWidth || 0;
		const height = host.visualViewport?.height || host.innerHeight || 0;
		if (!width || !height) return rect.width > 0 && rect.height > 0;
		return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < width && rect.top < height;
	}

	function isCovering(sessionId) {
		return Boolean(active && active.sessionId === String(sessionId || ""));
	}

	function isHandled(sessionId) {
		const id = String(sessionId || "");
		if (!id) return false;
		if (active && active.sessionId === id) return true;
		if (recent && recent.sessionId === id) {
			if (Date.now() - recent.at <= RECENT_COVER_TTL_MS) return true;
			recent = null;
		}
		return false;
	}

	function hasActiveCover() {
		return Boolean(active && active.el && active.el.isConnected);
	}

	function markReady(sessionId) {
		if (!matches(sessionId)) return false;
		const entry = active;
		entry.contentReady = true;
		const settled = isPrimarySessionSettled(host, entry.sessionId);
		if (settled) {
			markTargetReady(entry);
		}
		return true;
	}

	function cancel(sessionId, token) {
		if (!matches(sessionId, token)) return false;
		teardown(active, { recordRecent: false });
		return true;
	}

	return Object.freeze({
		begin,
		releaseHold,
		isVisible,
		isCovering,
		isHandled,
		hasActiveCover,
		markReady,
		noteSession,
		cancel,
	});
}

const tavernStoryTransitionCover = typeof window !== "undefined" ? createStoryTransitionCover(window) : null;
if (typeof window !== "undefined" && tavernStoryTransitionCover) {
	window.__dshStoryTransitionCover = tavernStoryTransitionCover;
}
