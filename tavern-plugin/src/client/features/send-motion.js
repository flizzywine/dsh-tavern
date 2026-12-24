// A send animation is a view-only handoff. Arm at the actual input submit,
// bind to the host's accepted request id, then let the real user bubble land.
// The lift starts at acceptance; waiting for the bubble to render must not
// leave a silent gap after the native arrow has already launched.
// Never synthesize a user row, intercept a click, or delay submission.
function createTavernSendMotion(view) {
    const doc = view?.document;
    const PROFILES = {
        mobile: {
            launchMs: 120,
            fadeMs: 150,
            waitMs: 700,
            budget: 240,
            nativeBudget: 260,
            minFlightMs: 150,
            easing: "cubic-bezier(.2,.75,.23,1)",
            launchEasing: "cubic-bezier(.2,.75,.23,1)",
            iconDuration: 170,
            iconUp: -14,
            iconDown: 10,
            initialRadius: "8px"
        },
        desktop: {
            launchMs: 110,
            fadeMs: 130,
            waitMs: 650,
            minFlightMs: 160,
            maxFlightMs: 270,
            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
            launchEasing: "cubic-bezier(0.22, 1, 0.36, 1)",
            iconDuration: 150,
            iconUp: -10,
            iconDown: 7,
            initialRadius: "12px"
        }
    };
    let armed = null, active = null, lastPointer = null;
    const normalize = text => String(text || "").trim();
    const enabled = () => Boolean(doc &&
        !view.matchMedia?.("(prefers-reduced-motion: reduce)").matches &&
        doc.documentElement.getAttribute("data-dsh-motion") !== "reduced");
    const now = () => view.performance.now();
    function resolveProfile(source) {
        if (source === "native") return "mobile";
        if (source === "click" && lastPointer && now() - lastPointer.at < 1500) {
            if (lastPointer.type === "mouse") return "desktop";
            if (lastPointer.type === "touch") return "mobile";
        }
        return !view.DshTavernNative && !view.matchMedia?.("(pointer: coarse)").matches
            ? "desktop"
            : "mobile";
    }
    function measureDesktopOrigin(root, rootRect) {
        if (!doc.createTreeWalker || !doc.createRange) return null;
        const walker = doc.createTreeWalker(root, view.NodeFilter?.SHOW_TEXT ?? 4);
        let firstNode = null, firstOffset = 0, lastNode = null, lastOffset = 0;
        let node;
        while ((node = walker.nextNode())) {
            const value = node.nodeValue || "";
            const firstMatch = value.search(/\S/);
            if (firstMatch === -1) continue;
            if (!firstNode) { firstNode = node; firstOffset = firstMatch; }
            const trimmedEnd = value.replace(/\s+$/, "").length;
            lastNode = node;
            lastOffset = trimmedEnd;
        }
        if (!firstNode || !lastNode) return null;
        let r;
        try {
            const range = doc.createRange();
            range.setStart(firstNode, firstOffset);
            range.setEnd(lastNode, lastOffset);
            r = range.getBoundingClientRect();
        } catch (_) { return null; }
        if (!validRect(r)) return null;
        if (r.top < rootRect.top - 4 || r.bottom > rootRect.bottom + 4 ||
            r.left < rootRect.left - 4 || r.right > rootRect.right + 4) return null;
        const sourceStyle = view.getComputedStyle(root);
        const lineHeight = parseFloat(sourceStyle.lineHeight);
        const fontSize = parseFloat(sourceStyle.fontSize) || 14;
        let top, height;
        if (Number.isFinite(lineHeight) && r.height <= lineHeight) {
            const padY = (lineHeight - r.height) / 2;
            top = Math.max(rootRect.top, r.top - padY);
            height = Math.min(rootRect.bottom - top, Math.ceil(lineHeight));
        } else {
            const padY = Number.isFinite(lineHeight) ? Math.max(0, Math.min(6, (lineHeight - fontSize) / 2)) : 0;
            top = Math.max(rootRect.top, r.top - padY);
            height = Math.min(rootRect.bottom - top, Math.ceil(r.height + padY * 2 + 1));
        }
        const width = Math.min(Math.max(1, rootRect.right - r.left), Math.ceil(r.width) + 4);
        const tight = { left: r.left, top, width, height };
        return validRect(tight) ? tight : null;
    }
    function validRect(r) {
        return r && [r.left, r.top, r.width, r.height].every(Number.isFinite) &&
            r.width > 0 && r.height > 0;
    }
    function nativeRect(origin) {
        if (!origin || !Number.isFinite(origin.viewportWidth) || origin.viewportWidth <= 0) return null;
        const scale = view.innerWidth / origin.viewportWidth;
        const r = { left: origin.left * scale, top: origin.top * scale,
            width: origin.width * scale, height: origin.height * scale };
        return validRect(r) ? r : null;
    }
    function visible(node) {
        if (!node?.isConnected || node.closest("[hidden], [inert], [aria-hidden=true]")) return false;
        const r = node.getBoundingClientRect();
        const scroller = node.closest("[data-conversation-scroll]");
        const clip = scroller?.getBoundingClientRect();
        const top = Math.max(0, clip?.top || 0), bottom = Math.min(view.innerHeight, clip?.bottom || view.innerHeight);
        return validRect(r) && r.bottom > top && r.top < bottom && r.right > 0 && r.left < view.innerWidth &&
            view.getComputedStyle(node).visibility !== "hidden";
    }
    function shadow(value) {
        return value && value !== "none" ? value : "0 0 0 rgba(0,0,0,0)";
    }
    function matrix(value) {
        try { return value && value !== "none" ? new view.DOMMatrixReadOnly(value) : null; }
        catch (_) { return null; }
    }
    function snapshot(node) {
        const s = view.getComputedStyle(node);
        return { transform: s.transform && s.transform !== "none" ? s.transform : "translate3d(0,0,0)",
            width: s.width, height: s.height, padding: s.padding,
            borderRadius: s.borderRadius, backgroundColor: s.backgroundColor,
            color: s.color, fontSize: s.fontSize, opacity: s.opacity,
            boxShadow: shadow(s.boxShadow) };
    }
    function track(job, animation) {
        if (!animation) return null;
        (job.animations ||= new Set()).add(animation);
        const release = () => job.animations?.delete(animation);
        animation.finished.then(release, release);
        return animation;
    }
    function cancelLayers(job) {
        if (!job.animations) return;
        for (const animation of [...job.animations]) {
            try { animation.cancel(); } catch (_) {}
        }
        job.animations.clear();
        job.animation = null;
    }
    function dispose(job) {
        if (!job || job.disposed) return;
        job.disposed = true;
        job.observer?.disconnect();
        if (job.frame != null) view.cancelAnimationFrame(job.frame);
        if (job.timer != null) view.clearTimeout(job.timer);
        cancelLayers(job);
        job.iconAnimation?.cancel();
        job.layer?.remove();
        job.target?.removeAttribute("data-dsh-send-handoff");
        if (active === job) active = null;
    }
    function cancel() { armed = null; dispose(active); }
    function arm(sessionId, input, source, origin) {
        if (!enabled() || !sessionId || !input?.state?.getSnapshot || !["click", "enter", "native"].includes(source)) return;
        const snapshot = input.state.getSnapshot();
        const text = normalize(snapshot.draft);
        // Attachments, references, commands and templates can change the actual
        // rendered text. Let those use the host's ordinary visual behavior.
        if (!text || text.startsWith("/") || snapshot.phase !== "plain" || snapshot.attachmentIds?.length ||
            snapshot.occurrences?.length || input.draftEditor?.projection?.quotes?.length ||
            input.editor?.isComposing?.()) return;
        const root = input.editor?.getRootElement?.();
        if (!root?.isConnected || (source !== "native" && !visible(root))) return;
        if (source !== "native" && armed?.source === "native" && armed.sessionId === String(sessionId) &&
            armed.text === text && now() - armed.at < 600) return;
        cancel();
        const card = root.closest("[data-composer-card]");
        const profile = resolveProfile(source);
        let rect, tightOrigin = false;
        if (source === "native") {
            rect = nativeRect(origin);
        } else {
            const rootRect = root.getBoundingClientRect();
            const tight = profile === "desktop" ? measureDesktopOrigin(root, rootRect) : null;
            if (tight) {
                rect = tight;
                tightOrigin = true;
            } else {
                rect = rootRect;
            }
        }
        if (!validRect(rect)) return;
        const rawCardRect = card ? card.getBoundingClientRect() : null;
        const cardRect = validRect(rawCardRect) ? rawCardRect : null;
        const candidateButton = (profile === "desktop" ? (source === "click" || source === "enter") : source === "click")
            ? card?.querySelector('button[class*="_primary"][aria-busy="false"]')
            : null;
        const button = profile === "desktop"
            ? (candidateButton && !candidateButton.querySelector("svg rect") ? candidateButton : null)
            : candidateButton;
        armed = { sessionId: String(sessionId), text, source, profile, root, rect, tightOrigin, cardRect, button, at: now() };
    }
    function find(job) {
        const nodes = doc.querySelectorAll("[data-dsh-send-request][data-dsh-send-session]");
        for (let i = nodes.length - 1; i >= 0; i--) {
            const node = nodes[i];
            if (node.dataset.dshSendRequest !== job.id || node.dataset.dshSendSession !== job.sessionId ||
                normalize(node.textContent) !== job.text || node.querySelector("iframe") ||
                node.closest("[data-story-held], [data-story-phase=settling]")) continue;
            if (node === job.target && node.isConnected) return node;
            if (visible(node)) return node;
        }
        return null;
    }
    function makeLayer(job) {
        if (job.layer) return job.layer;
        const cfg = PROFILES[job.profile];
        const sourceStyle = view.getComputedStyle(job.root);
        const layer = doc.createElement("div");
        layer.className = "dsh-tavern-send-flight";
        layer.dataset.dshSendProfile = job.profile;
        layer.setAttribute("aria-hidden", "true");
        layer.textContent = job.text;
        Object.assign(layer.style, { left: job.rect.left + "px", top: job.rect.top + "px",
            width: job.rect.width + "px", height: job.rect.height + "px",
            fontFamily: sourceStyle.fontFamily, color: sourceStyle.color,
            lineHeight: sourceStyle.lineHeight, fontSize: sourceStyle.fontSize,
            letterSpacing: sourceStyle.letterSpacing,
            padding: job.tightOrigin ? "0px" : (sourceStyle.padding || "0"),
            borderRadius: cfg.initialRadius, backgroundColor: "transparent" });
        job.layer = layer;
        return layer;
    }
    // The real bubble may not be in the DOM yet. Lift the draft on acceptance
    // anyway, then retarget the same layer the moment the requested bubble exists.
    function launch(job) {
        const cfg = PROFILES[job.profile];
        const layer = makeLayer(job);
        if (!layer.isConnected) doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        const start = job.rect;
        let keyframes;
        if (job.profile === "desktop") {
            const lift = Math.max(8, Math.min(16, start.height * .38));
            const columnRight = validRect(job.cardRect) ? job.cardRect.right : view.innerWidth;
            const right = Math.max(6, Math.min(24, Math.max(0, columnRight - (start.left + start.width)) * .06 + 4));
            keyframes = [
                { transform: "translate3d(0,0,0) scale(1)", opacity: 1, boxShadow: "0 0 0 rgba(0,0,0,0)" },
                { transform: "translate3d(" + right * .7 + "px," + (-lift * .82) + "px,0) scale(1.01)",
                    opacity: .98, boxShadow: "0 0 0 rgba(0,0,0,0)", offset: .68 },
                { transform: "translate3d(" + right + "px," + (-lift) + "px,0) scale(1)",
                    opacity: .96, boxShadow: "0 0 0 rgba(0,0,0,0)" }
            ];
        } else {
            const lift = Math.max(18, Math.min(30, start.height * .55));
            const right = Math.max(2, Math.min(14, (view.innerWidth - start.left - start.width) * .22 + 4));
            keyframes = [
                { transform: "translate3d(0,0,0) scale(1)", opacity: 1, boxShadow: "0 0 0 rgba(0,0,0,0)" },
                { transform: "translate3d(" + right * .72 + "px," + (-lift * .84) + "px,0) scale(1.04)",
                    opacity: 1, boxShadow: "0 12px 28px rgba(0,0,0,.18)", offset: .7 },
                { transform: "translate3d(" + right + "px," + (-lift) + "px,0) scale(1.02)",
                    opacity: 1, boxShadow: "0 8px 20px rgba(0,0,0,.12)" }
            ];
        }
        job.phase = "launch";
        layer.dataset.dshSendPhase = "launch";
        const animation = layer.animate(keyframes, { duration: cfg.launchMs, easing: cfg.launchEasing, fill: "forwards" });
        job.animation = track(job, animation);
        animation.finished.then(() => {
            if (active !== job || job.disposed || job.phase !== "launch") return;
            const fade = layer.animate([{ opacity: snapshot(layer).opacity }, { opacity: 0 }],
                { duration: cfg.fadeMs, easing: "ease-out", fill: "forwards" });
            job.phase = "fade";
            layer.dataset.dshSendPhase = "fade";
            job.animation = track(job, fade);
            fade.finished.then(() => {
                if (active === job && job.phase === "fade") dispose(job);
            }, () => {});
        }, () => {});
    }
    function animateToTarget(job, target, duration) {
        const cfg = PROFILES[job.profile];
        const end = target.getBoundingClientRect(), start = job.rect;
        if (!validRect(end) || !validRect(start) || typeof target.animate !== "function") return dispose(job);
        const style = view.getComputedStyle(target);
        const layer = makeLayer(job);
        const existed = layer.isConnected;
        if (!existed) doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        const current = snapshot(layer);
        cancelLayers(job);
        if (job.target && job.target !== target) job.target.removeAttribute("data-dsh-send-handoff");
        job.target = target;
        job.destination = end;
        target.setAttribute("data-dsh-send-handoff", "");
        job.phase = "flight";
        layer.dataset.dshSendPhase = "flight";
        if (style.fontFamily) layer.style.fontFamily = style.fontFamily;
        if (style.fontWeight) layer.style.fontWeight = style.fontWeight;
        if (style.fontStyle) layer.style.fontStyle = style.fontStyle;
        const dx = end.left - start.left, dy = end.top - start.top;
        const m = matrix(current.transform);
        const tx = m ? m.m41 : 0, ty = m ? m.m42 : 0;
        const scale = m ? Math.sqrt(m.a * m.a + m.b * m.b) : 1;
        let arc, midOffset, midProgress, midScale, midShadow, flight;
        if (job.profile === "desktop") {
            const dist = Math.hypot(dx - tx, dy - ty);
            const base = Math.round(Math.max(185, Math.min(cfg.maxFlightMs, 170 + dist * .14)));
            flight = existed ? Math.max(cfg.minFlightMs, base - (now() - job.startedAt)) : base;
            arc = Math.min(10, Math.abs(dy) * .06);
            midOffset = .52;
            midProgress = .56;
            midScale = scale + (1 - scale) * .6;
            midShadow = "0 4px 14px rgba(0,0,0,.08)";
        } else {
            arc = Math.min(22, Math.abs(dy) * .12);
            midOffset = .55;
            midProgress = .55;
            midScale = scale + (1 - scale) * .55;
            midShadow = "0 8px 22px rgba(0,0,0,.14)";
            flight = Math.max(cfg.minFlightMs, duration);
        }
        const animation = layer.animate([
            { transform: "translate3d(" + tx + "px," + ty + "px,0) scale(" + scale + ")",
                width: current.width, height: current.height, padding: current.padding,
                borderRadius: current.borderRadius, backgroundColor: current.backgroundColor,
                color: current.color, fontSize: current.fontSize, opacity: current.opacity,
                boxShadow: current.boxShadow },
            { transform: "translate3d(" + (tx + (dx - tx) * midProgress) + "px," + (ty + (dy - ty) * midProgress - arc) + "px,0) scale(" +
                    midScale + ")", opacity: 1,
                boxShadow: midShadow, offset: midOffset },
            { transform: "translate3d(" + dx + "px," + dy + "px,0) scale(1)",
                width: end.width + "px", height: end.height + "px", padding: style.padding,
                borderRadius: style.borderRadius, backgroundColor: style.backgroundColor,
                color: style.color, fontSize: style.fontSize, opacity: 1,
                letterSpacing: style.letterSpacing, lineHeight: style.lineHeight,
                boxShadow: shadow(style.boxShadow) }
        ], { duration: flight, easing: cfg.easing, fill: "forwards" });
        job.animation = track(job, animation);
        view.clearTimeout(job.timer);
        job.timer = view.setTimeout(() => dispose(job), flight + 140);
        animation.finished.then(() => dispose(job), () => {});
    }
    function admit(sessionId, text, requestId) {
        const job = armed;
        if (!job || job.sessionId !== String(sessionId) || job.text !== normalize(text)) return;
        armed = null;
        if (!enabled() || !requestId || now() - job.at > 900 || !job.root.isConnected) return;
        const cfg = PROFILES[job.profile];
        job.id = String(requestId);
        job.startedAt = now();
        job.budget = job.source === "native" ? cfg.nativeBudget : (cfg.budget || cfg.maxFlightMs);
        active = job;
        try {
            if (job.button?.isConnected) {
                const icon = job.button.querySelector("svg");
                job.iconAnimation = icon?.animate?.([
                    { transform: "translateY(0)", opacity: 1 },
                    { transform: "translateY(" + cfg.iconUp + "px)", opacity: 0, offset: .4 },
                    { transform: "translateY(" + cfg.iconDown + "px)", opacity: 0, offset: .6 },
                    { transform: "translateY(0)", opacity: 1 }
                ], { duration: cfg.iconDuration, easing: cfg.easing });
            }
            job.timer = view.setTimeout(() => dispose(job), cfg.waitMs);
            const target = find(job);
            if (target) animateToTarget(job, target, job.budget);
            else launch(job);
            if (job.disposed) return;
            function schedule() {
                if (active === job && job.frame == null) job.frame = view.requestAnimationFrame(inspect);
            }
            function inspect() {
                job.frame = null;
                if (active !== job || !enabled() || !job.root.isConnected || doc.hidden) return dispose(job);
                const next = find(job);
                if (!next) {
                    if (job.phase === "flight") dispose(job);
                    else schedule(); // also handles the host scrolling the new row into view
                    return;
                }
                if (!job.target) {
                    // A bubble that arrives while the fallback is almost gone
                    // should simply appear, not make a faint layer swell back up.
                    if (job.phase === "fade" && Number(snapshot(job.layer).opacity) < .35) return dispose(job);
                    animateToTarget(job, next, job.profile === "desktop" ? 0 : Math.max(cfg.minFlightMs, job.budget - (now() - job.startedAt)));
                    return;
                }
                if (next !== job.target) {
                    const r = next.getBoundingClientRect(), d = job.destination;
                    if (Math.abs(r.top - d.top) > 12 || Math.abs(r.left - d.left) > 12) return dispose(job);
                    job.target?.removeAttribute("data-dsh-send-handoff");
                    job.target = next;
                    next.setAttribute("data-dsh-send-handoff", "");
                }
            }
            job.observer = new view.MutationObserver(() => {
                if (active !== job || job.disposed) return;
                // Catch the new bubble before paint whenever possible, so it does
                // not flash in one frame and then get hidden by the handoff.
                if (!job.target) inspect();
                else schedule();
            });
            job.observer.observe(doc.body, { childList: true, subtree: true, attributes: true,
                attributeFilter: ["data-dsh-send-request", "data-dsh-send-session", "data-story-held", "data-story-phase", "hidden"] });
            schedule();
        } catch (_) { dispose(job); }
    }
    function install() {
        if (!doc) return () => {};
        const stop = () => cancel();
        const onPointerDown = event => {
            if (event?.pointerType) lastPointer = { type: event.pointerType, at: now() };
            cancel();
        };
        view.addEventListener("pagehide", stop);
        doc.addEventListener("visibilitychange", stop);
        // Navigation/new touch must never leave an overlay covering another chat.
        view.addEventListener("pointerdown", onPointerDown, { capture: true, passive: true });
        view.addEventListener("wheel", stop, { capture: true, passive: true });
        return () => {
            view.removeEventListener("pagehide", stop);
            doc.removeEventListener("visibilitychange", stop);
            view.removeEventListener("pointerdown", onPointerDown, true);
            view.removeEventListener("wheel", stop, true);
            cancel();
        };
    }
    return { arm, admit, install, enabled, cancel };
}
const tavernSendMotion = createTavernSendMotion(typeof window !== "undefined" ? window : null);
