// A send animation is a view-only handoff. Arm at the actual input submit,
// bind to the host's accepted request id, then let the real user bubble land.
// The lift starts at acceptance; waiting for the bubble to render must not
// leave a silent gap after the native arrow has already launched.
// Never synthesize a user row, intercept a click, or delay submission.
function createTavernSendMotion(view) {
    const doc = view?.document;
    const LAUNCH_MS = 120;
    const FADE_MS = 150;
    const WAIT_MS = 700;
    let armed = null, active = null;
    const normalize = text => String(text || "").trim();
    const enabled = () => Boolean(doc && (view.DshTavernNative || view.matchMedia?.("(pointer: coarse)").matches) &&
        !view.matchMedia?.("(prefers-reduced-motion: reduce)").matches &&
        doc.documentElement.getAttribute("data-dsh-motion") !== "reduced");
    const now = () => view.performance.now();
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
        const rect = source === "native" ? nativeRect(origin) : root.getBoundingClientRect();
        if (!validRect(rect)) return;
        const button = source === "click" && card?.querySelector('button[class*="_primary"][aria-busy="false"]');
        armed = { sessionId: String(sessionId), text, source, root, rect, button, at: now() };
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
        const sourceStyle = view.getComputedStyle(job.root);
        const layer = doc.createElement("div");
        layer.className = "dsh-tavern-send-flight";
        layer.setAttribute("aria-hidden", "true");
        layer.textContent = job.text;
        Object.assign(layer.style, { left: job.rect.left + "px", top: job.rect.top + "px",
            width: job.rect.width + "px", height: job.rect.height + "px",
            fontFamily: sourceStyle.fontFamily, color: sourceStyle.color,
            lineHeight: sourceStyle.lineHeight, fontSize: sourceStyle.fontSize,
            letterSpacing: sourceStyle.letterSpacing,
            padding: sourceStyle.padding || "0", borderRadius: "8px", backgroundColor: "transparent" });
        job.layer = layer;
        return layer;
    }
    // The real bubble may not be in the DOM yet. Lift the draft on acceptance
    // anyway, then retarget the same layer the moment the requested bubble exists.
    function launch(job) {
        const layer = makeLayer(job);
        if (!layer.isConnected) doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        const start = job.rect;
        const lift = Math.max(18, Math.min(30, start.height * .55));
        const right = Math.max(2, Math.min(14, (view.innerWidth - start.left - start.width) * .22 + 4));
        job.phase = "launch";
        layer.dataset.dshSendPhase = "launch";
        const animation = layer.animate([
            { transform: "translate3d(0,0,0) scale(1)", opacity: 1, boxShadow: "0 0 0 rgba(0,0,0,0)" },
            { transform: "translate3d(" + right * .72 + "px," + (-lift * .84) + "px,0) scale(1.04)",
                opacity: 1, boxShadow: "0 12px 28px rgba(0,0,0,.18)", offset: .7 },
            { transform: "translate3d(" + right + "px," + (-lift) + "px,0) scale(1.02)",
                opacity: 1, boxShadow: "0 8px 20px rgba(0,0,0,.12)" }
        ], { duration: LAUNCH_MS, easing: "cubic-bezier(.2,.75,.23,1)", fill: "forwards" });
        job.animation = track(job, animation);
        animation.finished.then(() => {
            if (active !== job || job.disposed || job.phase !== "launch") return;
            const fade = layer.animate([{ opacity: snapshot(layer).opacity }, { opacity: 0 }],
                { duration: FADE_MS, easing: "ease-out", fill: "forwards" });
            job.phase = "fade";
            layer.dataset.dshSendPhase = "fade";
            job.animation = track(job, fade);
            fade.finished.then(() => {
                if (active === job && job.phase === "fade") dispose(job);
            }, () => {});
        }, () => {});
    }
    function animateToTarget(job, target, duration) {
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
        const arc = Math.min(22, Math.abs(dy) * .12);
        const m = matrix(current.transform);
        const tx = m ? m.m41 : 0, ty = m ? m.m42 : 0;
        const scale = m ? Math.sqrt(m.a * m.a + m.b * m.b) : 1;
        const flight = Math.max(150, duration);
        const animation = layer.animate([
            { transform: "translate3d(" + tx + "px," + ty + "px,0) scale(" + scale + ")",
                width: current.width, height: current.height, padding: current.padding,
                borderRadius: current.borderRadius, backgroundColor: current.backgroundColor,
                color: current.color, fontSize: current.fontSize, opacity: current.opacity,
                boxShadow: current.boxShadow },
            { transform: "translate3d(" + (tx + (dx - tx) * .55) + "px," + (ty + (dy - ty) * .55 - arc) + "px,0) scale(" +
                    (scale + (1 - scale) * .55) + ")", opacity: 1,
                boxShadow: "0 8px 22px rgba(0,0,0,.14)", offset: .55 },
            { transform: "translate3d(" + dx + "px," + dy + "px,0) scale(1)",
                width: end.width + "px", height: end.height + "px", padding: style.padding,
                borderRadius: style.borderRadius, backgroundColor: style.backgroundColor,
                color: style.color, fontSize: style.fontSize, opacity: 1,
                letterSpacing: style.letterSpacing, lineHeight: style.lineHeight,
                boxShadow: shadow(style.boxShadow) }
        ], { duration: flight, easing: "cubic-bezier(.2,.75,.23,1)", fill: "forwards" });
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
        job.id = String(requestId);
        job.startedAt = now();
        job.budget = job.source === "native" ? 260 : 240;
        active = job;
        try {
            if (job.button?.isConnected) {
                const icon = job.button.querySelector("svg");
                job.iconAnimation = icon?.animate?.([
                    { transform: "translateY(0)", opacity: 1 },
                    { transform: "translateY(-14px)", opacity: 0, offset: .4 },
                    { transform: "translateY(10px)", opacity: 0, offset: .6 },
                    { transform: "translateY(0)", opacity: 1 }
                ], { duration: 170, easing: "cubic-bezier(.2,.75,.23,1)" });
            }
            job.timer = view.setTimeout(() => dispose(job), WAIT_MS);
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
                    animateToTarget(job, next, Math.max(150, job.budget - (now() - job.startedAt)));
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
        view.addEventListener("pagehide", stop);
        doc.addEventListener("visibilitychange", stop);
        // Navigation/new touch must never leave an overlay covering another chat.
        view.addEventListener("pointerdown", stop, { capture: true, passive: true });
        view.addEventListener("wheel", stop, { capture: true, passive: true });
        return () => {
            view.removeEventListener("pagehide", stop);
            doc.removeEventListener("visibilitychange", stop);
            view.removeEventListener("pointerdown", stop, true);
            view.removeEventListener("wheel", stop, true);
            cancel();
        };
    }
    return { arm, admit, install, enabled, cancel };
}
const tavernSendMotion = createTavernSendMotion(typeof window !== "undefined" ? window : null);
