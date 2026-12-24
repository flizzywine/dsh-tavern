// A send animation is a view-only handoff. Arm at the actual input submit,
// bind to the host's accepted request id, then measure the real user bubble.
// Never synthesize a user row, intercept a click, or delay submission.
function createTavernSendMotion(view) {
    const doc = view?.document;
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
    function dispose(job) {
        if (!job || job.disposed) return;
        job.disposed = true;
        job.observer?.disconnect();
        if (job.frame != null) view.cancelAnimationFrame(job.frame);
        if (job.timer != null) view.clearTimeout(job.timer);
        job.animation?.cancel();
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
    function animate(job, target) {
        const end = target.getBoundingClientRect(), start = job.rect;
        if (!validRect(end) || !validRect(start) || !target.animate) return dispose(job);
        const style = view.getComputedStyle(target);
        const layer = doc.createElement("div");
        layer.className = "dsh-tavern-send-flight";
        layer.setAttribute("aria-hidden", "true");
        layer.textContent = job.text;
        const sourceStyle = view.getComputedStyle(job.root);
        Object.assign(layer.style, { left: start.left + "px", top: start.top + "px",
            width: start.width + "px", height: start.height + "px",
            fontFamily: style.fontFamily, color: style.color, lineHeight: style.lineHeight,
            fontSize: sourceStyle.fontSize || style.fontSize, padding: sourceStyle.padding || "0",
            borderRadius: "8px", backgroundColor: "transparent" });
        job.layer = layer;
        job.target = target;
        job.destination = end;
        target.setAttribute("data-dsh-send-handoff", "");
        doc.body.appendChild(layer);
        const dx = end.left - start.left, dy = end.top - start.top;
        const duration = job.source === "native" ? 310 : 260;
        job.animation = layer.animate([
            { transform: "translate3d(0,0,0)", width: start.width + "px", height: start.height + "px",
                padding: sourceStyle.padding || "0", borderRadius: "8px", backgroundColor: "transparent",
                fontSize: sourceStyle.fontSize || style.fontSize },
            { transform: "translate3d(" + dx + "px," + dy + "px,0)", width: end.width + "px", height: end.height + "px",
                padding: style.padding, borderRadius: style.borderRadius, backgroundColor: style.backgroundColor,
                fontSize: style.fontSize }
        ], { duration, easing: "cubic-bezier(.2,.75,.23,1)", fill: "forwards" });
        job.animation.finished.then(() => dispose(job), () => dispose(job));
        // If optimistic -> committed swaps the element, keep the same request's
        // real bubble covered only while our one travelling text layer exists.
        job.timer = view.setTimeout(() => dispose(job), duration + 90);
    }
    function admit(sessionId, text, requestId) {
        const job = armed;
        if (!job || job.sessionId !== String(sessionId) || job.text !== normalize(text)) return;
        armed = null;
        if (!enabled() || !requestId || now() - job.at > 900 || !job.root.isConnected) return;
        job.id = String(requestId);
        active = job;
        try {
            if (job.button?.isConnected) {
                const icon = job.button.querySelector("svg");
                job.iconAnimation = icon?.animate?.([
                    { transform: "translateY(0)", opacity: 1 },
                    { transform: "translateY(-12px)", opacity: 0, offset: .4 },
                    { transform: "translateY(9px)", opacity: 0, offset: .6 },
                    { transform: "translateY(0)", opacity: 1 }
                ], { duration: 200, easing: "cubic-bezier(.2,.75,.23,1)" });
            }
            function inspect() {
                job.frame = null;
                if (active !== job || !enabled() || !job.root.isConnected || doc.hidden) return dispose(job);
                const target = find(job);
                if (!target) {
                    if (job.animation) dispose(job);
                    else schedule(); // also handles the host scrolling the new row into view
                    return;
                }
                if (!job.animation) {
                    view.clearTimeout(job.timer);
                    animate(job, target);
                } else if (target !== job.target) {
                    const r = target.getBoundingClientRect(), d = job.destination;
                    if (Math.abs(r.top - d.top) > 12 || Math.abs(r.left - d.left) > 12) return dispose(job);
                    job.target?.removeAttribute("data-dsh-send-handoff");
                    job.target = target;
                    target.setAttribute("data-dsh-send-handoff", "");
                }
            }
            const schedule = () => {
                if (active === job && job.frame == null) job.frame = view.requestAnimationFrame(inspect);
            };
            job.observer = new view.MutationObserver(schedule);
            job.observer.observe(doc.body, { childList: true, subtree: true, attributes: true,
                attributeFilter: ["data-dsh-send-request", "data-dsh-send-session", "data-story-held", "data-story-phase", "hidden"] });
            job.timer = view.setTimeout(() => dispose(job), 600);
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
