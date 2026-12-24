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
            waitMs: 650,
            minFlightMs: 380,
            maxFlightMs: 480,
            easing: "cubic-bezier(0.38, 0.04, 0.22, 1)",
            iconDuration: 220,
            iconUp: -10,
            iconDown: 7
        }
    };
    let armed = null, active = null, lastPointer = null;
    const placeholderFadeTimers = new WeakMap();
    const normalize = text => String(text || "").trim();
    const compact = text => String(text || "").replace(/\s+/g, "");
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
    function transparentOf(color) {
        const m = String(color || "").match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*[\d.]+)?\s*\)$/);
        return m ? "rgba(" + m[1] + ", " + m[2] + ", " + m[3] + ", 0)" : "transparent";
    }
    function measureDesktopOrigin(root, rootRect) {
        const sourceStyle = view.getComputedStyle(root);
        const padL = parseFloat(sourceStyle.paddingLeft) || 0;
        const padT = parseFloat(sourceStyle.paddingTop) || 0;
        const fallback = {
            left: rootRect.left + padL,
            top: rootRect.top + padT,
            width: Math.max(1, rootRect.width - padL),
            height: Math.max(1, rootRect.height - padT)
        };
        if (!doc.createTreeWalker || !doc.createRange) return fallback;
        const walker = doc.createTreeWalker(root, view.NodeFilter?.SHOW_TEXT ?? 4);
        let firstNode = null, firstOffset = 0, lastNode = null, lastOffset = 0;
        let node;
        while ((node = walker.nextNode())) {
            const value = node.nodeValue || "";
            const firstMatch = value.search(/\S/);
            if (firstMatch === -1) continue;
            if (!firstNode) { firstNode = node; firstOffset = firstMatch; }
            lastNode = node;
            lastOffset = value.replace(/\s+$/, "").length;
        }
        if (!firstNode || !lastNode) return fallback;
        let r;
        try {
            const range = doc.createRange();
            range.setStart(firstNode, firstOffset);
            range.setEnd(lastNode, lastOffset);
            r = range.getBoundingClientRect();
        } catch (_) { return fallback; }
        if (!validRect(r)) return fallback;
        if (r.top < rootRect.top - 4 || r.bottom > rootRect.bottom + 4 ||
            r.left < rootRect.left - 4 || r.right > rootRect.right + 4) return fallback;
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
        return validRect(tight) ? tight : fallback;
    }
    function captureSource(root, rawRect, card, isNative) {
        const rs = view.getComputedStyle(root);
        const padL = parseFloat(rs.paddingLeft) || 0;
        const padT = parseFloat(rs.paddingTop) || 0;
        const padR = parseFloat(rs.paddingRight) || 0;
        const style = {
            fontFamily: rs.fontFamily,
            fontSize: rs.fontSize,
            fontWeight: rs.fontWeight,
            fontStyle: rs.fontStyle,
            lineHeight: rs.lineHeight,
            letterSpacing: rs.letterSpacing,
            color: rs.color,
            padding: rs.padding || "0"
        };
        if (isNative) {
            return {
                style,
                clipBox: { left: rawRect.left, top: rawRect.top, width: rawRect.width, height: rawRect.height, scrollOffset: 0 }
            };
        }
        let clipRect = rawRect;
        let cur = root.parentElement;
        while (cur && cur !== doc.body) {
            const ov = view.getComputedStyle(cur).overflowY;
            const isScroller = ov === "auto" || ov === "scroll" || ov === "hidden" || ov === "clip" ||
                cur.matches?.("[data-input-scroll], [class*=\"_scroll\"]");
            if (isScroller) {
                const cr = cur.getBoundingClientRect();
                if (validRect(cr)) { clipRect = cr; break; }
            }
            if (cur === card) break;
            cur = cur.parentElement;
        }
        const visTop = Math.max(rawRect.top + padT, clipRect.top);
        const visBottom = Math.min(rawRect.bottom, clipRect.bottom);
        const visLeft = rawRect.left + padL;
        const visWidth = Math.max(1, rawRect.width - padL - padR);
        const visHeight = Math.max(1, visBottom - visTop);
        const scrollOffset = Math.max(0, visTop - (rawRect.top + padT));
        return {
            style,
            clipBox: { left: visLeft, top: visTop, width: visWidth, height: visHeight, scrollOffset }
        };
    }
    function hideSource(job) {
        if (!job?.root?.isConnected || job.sourceHidden) return;
        if (compact(job.root.textContent) !== compact(job.text)) return;
        if (!job.onSourceInput) {
            const onInput = () => { revealSource(job); revealPlaceholder(job, false); };
            job.onSourceInput = onInput;
            job.root.addEventListener("input", onInput, { capture: true });
        }
        job.sourceHidden = true;
        job.root.setAttribute("data-dsh-send-source-hidden", "");
    }
    function revealSource(job) {
        if (!job) return;
        if (job.sourceHidden) {
            job.sourceHidden = false;
            job.root?.removeAttribute("data-dsh-send-source-hidden");
        }
        if (!job.placeholderHidden && job.onSourceInput && job.root) {
            try { job.root.removeEventListener("input", job.onSourceInput, true); } catch (_) {}
            job.onSourceInput = null;
        }
    }
    function hidePlaceholder(job) {
        if (!job?.root?.isConnected) return;
        const prevFade = placeholderFadeTimers.get(job.root);
        if (prevFade != null) {
            view.clearTimeout(prevFade);
            placeholderFadeTimers.delete(job.root);
        }
        job.root.removeAttribute("data-dsh-send-placeholder-fade");
        if (!job.onSourceInput) {
            const onInput = () => { revealSource(job); revealPlaceholder(job, false); };
            job.onSourceInput = onInput;
            job.root.addEventListener("input", onInput, { capture: true });
        }
        job.placeholderHidden = true;
        job.root.setAttribute("data-dsh-send-placeholder-hidden", "");
    }
    function revealPlaceholder(job, smooth) {
        if (!job) return;
        if (job.placeholderTimer != null) {
            view.clearTimeout(job.placeholderTimer);
            job.placeholderTimer = null;
        }
        const wasHidden = job.placeholderHidden;
        job.placeholderHidden = false;
        const root = job.root;
        if (root) {
            root.removeAttribute("data-dsh-send-placeholder-hidden");
            const prevFade = placeholderFadeTimers.get(root);
            if (prevFade != null) {
                view.clearTimeout(prevFade);
                placeholderFadeTimers.delete(root);
            }
            if (smooth && wasHidden && root.isConnected) {
                root.setAttribute("data-dsh-send-placeholder-fade", "");
                const timer = view.setTimeout(() => {
                    if (placeholderFadeTimers.get(root) === timer) {
                        placeholderFadeTimers.delete(root);
                        root.removeAttribute("data-dsh-send-placeholder-fade");
                    }
                }, 220);
                placeholderFadeTimers.set(root, timer);
            } else if (!smooth) {
                root.removeAttribute("data-dsh-send-placeholder-fade");
            }
        }
        if (!job.sourceHidden && job.onSourceInput && root) {
            try { root.removeEventListener("input", job.onSourceInput, true); } catch (_) {}
            job.onSourceInput = null;
        }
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
        if (job.placeholderTimer != null) { view.clearTimeout(job.placeholderTimer); job.placeholderTimer = null; }
        cancelLayers(job);
        revealSource(job);
        revealPlaceholder(job, false);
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
        const rawRect = source === "native" ? nativeRect(origin) : root.getBoundingClientRect();
        if (!validRect(rawRect)) return;
        const rect = profile === "desktop" ? measureDesktopOrigin(root, rawRect) : rawRect;
        if (!validRect(rect)) return;
        const sourceSnap = captureSource(root, rawRect, card, source === "native");
        const rawCardRect = card ? card.getBoundingClientRect() : null;
        const cardRect = validRect(rawCardRect) ? rawCardRect : null;
        const candidateButton = (profile === "desktop" ? (source === "click" || source === "enter") : source === "click")
            ? card?.querySelector('button[class*="_primary"][aria-busy="false"]')
            : null;
        const button = profile === "desktop"
            ? (candidateButton && !candidateButton.querySelector("svg rect") ? candidateButton : null)
            : candidateButton;
        armed = { sessionId: String(sessionId), text, source, profile, root, rect, sourceSnap, cardRect, button, at: now() };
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
        const sourceStyle = job.sourceSnap?.style || view.getComputedStyle(job.root);
        const clip = job.source !== "native" ? job.sourceSnap?.clipBox : null;
        const clipped = Boolean(clip && validRect(clip) && clip.height < job.rect.height - 2);
        const box = clipped ? clip : job.rect;
        const layer = doc.createElement("div");
        layer.className = "dsh-tavern-send-flight";
        layer.dataset.dshSendProfile = job.profile;
        layer.setAttribute("aria-hidden", "true");
        layer.textContent = job.text;
        Object.assign(layer.style, { left: box.left + "px", top: box.top + "px",
            width: box.width + "px", height: box.height + "px",
            fontFamily: sourceStyle.fontFamily, color: sourceStyle.color,
            lineHeight: sourceStyle.lineHeight, fontSize: sourceStyle.fontSize,
            letterSpacing: sourceStyle.letterSpacing,
            padding: clipped ? "0px" : (sourceStyle.padding || "0"),
            borderRadius: cfg.initialRadius, backgroundColor: "transparent" });
        job.layer = layer;
        return layer;
    }
    // Desktop flies a GPU-only copy sized to the final bubble for short text.
    // For long/wrapping or clipped drafts, use a non-overlapping dual-view morph
    // so text never re-wraps or spills out of the composer on frame 0.
    function animateDesktopFlight(job, target) {
        const cfg = PROFILES.desktop;
        const end = target.getBoundingClientRect();
        if (!validRect(end) || typeof target.animate !== "function") return dispose(job);
        const style = view.getComputedStyle(target);
        cancelLayers(job);
        if (job.target && job.target !== target) job.target.removeAttribute("data-dsh-send-handoff");
        job.target = target;
        job.destination = end;
        target.setAttribute("data-dsh-send-handoff", "");
        hideSource(job);
        const padL = parseFloat(style.paddingLeft) || 0;
        const padT = parseFloat(style.paddingTop) || 0;
        const padR = parseFloat(style.paddingRight) || 0;
        const padB = parseFloat(style.paddingBottom) || 0;
        const endContentWidth = Math.max(1, end.width - padL - padR);
        const endContentHeight = Math.max(1, end.height - padT - padB);
        const clip = job.sourceSnap?.clipBox;
        const needsMorph = Boolean(clip && validRect(clip) && (
            job.rect.width > endContentWidth + 12 ||
            endContentHeight > clip.height + 16 ||
            clip.scrollOffset > 2
        ));
        const layer = job.layer || doc.createElement("div");
        layer.className = "dsh-tavern-send-flight";
        layer.dataset.dshSendProfile = "desktop";
        layer.dataset.dshSendPhase = "flight";
        layer.setAttribute("aria-hidden", "true");
        job.layer = layer;
        if (!layer.isConnected) doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        let flight, animation;
        if (needsMorph) {
            layer.dataset.dshSendMorph = "true";
            Object.assign(layer.style, {
                left: end.left + "px",
                top: end.top + "px",
                width: end.width + "px",
                height: end.height + "px",
                padding: "0px",
                borderRadius: style.borderRadius,
                backgroundColor: style.backgroundColor
            });
            const srcStyle = job.sourceSnap.style;
            const srcView = doc.createElement("div");
            srcView.textContent = job.text;
            Object.assign(srcView.style, {
                position: "absolute",
                left: "0px",
                top: (-clip.scrollOffset) + "px",
                width: clip.width + "px",
                fontFamily: srcStyle.fontFamily,
                fontSize: srcStyle.fontSize,
                fontWeight: srcStyle.fontWeight,
                fontStyle: srcStyle.fontStyle,
                lineHeight: srcStyle.lineHeight,
                letterSpacing: srcStyle.letterSpacing,
                color: srcStyle.color,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                pointerEvents: "none"
            });
            const dstView = doc.createElement("div");
            dstView.textContent = job.text;
            Object.assign(dstView.style, {
                position: "absolute",
                left: padL + "px",
                top: padT + "px",
                width: endContentWidth + "px",
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
                fontWeight: style.fontWeight,
                fontStyle: style.fontStyle,
                lineHeight: style.lineHeight,
                letterSpacing: style.letterSpacing,
                color: style.color,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                pointerEvents: "none"
            });
            layer.replaceChildren(srcView, dstView);
            const fromX = clip.left - end.left;
            const fromY = clip.top - end.top;
            const dist = Math.hypot(fromX, fromY);
            flight = Math.round(Math.max(400, Math.min(490, 350 + dist * .24)));
            job.phase = "flight";
            animation = layer.animate([
                { transform: "translate3d(" + fromX + "px," + fromY + "px,0)",
                    width: clip.width + "px", height: clip.height + "px",
                    borderRadius: "14px",
                    backgroundColor: transparentOf(style.backgroundColor),
                    boxShadow: "0 0 0 rgba(0,0,0,0)" },
                { backgroundColor: style.backgroundColor,
                    boxShadow: "0 10px 26px rgba(0,0,0,.08)", offset: .26 },
                { height: end.height + "px", offset: .46 },
                { boxShadow: "0 4px 12px rgba(0,0,0,.04)", offset: .78 },
                { transform: "translate3d(0,0,0)",
                    width: end.width + "px", height: end.height + "px",
                    borderRadius: style.borderRadius,
                    backgroundColor: style.backgroundColor,
                    boxShadow: shadow(style.boxShadow) }
            ], { duration: flight, easing: cfg.easing, fill: "forwards" });
            const srcAnim = srcView.animate([
                { opacity: 1 },
                { opacity: 0, offset: .22 },
                { opacity: 0 }
            ], { duration: flight, easing: "ease-out", fill: "forwards" });
            const dstAnim = dstView.animate([
                { opacity: 0 },
                { opacity: 0, offset: .24 },
                { opacity: 1, offset: .54 },
                { opacity: 1 }
            ], { duration: flight, easing: "ease-out", fill: "forwards" });
            track(job, srcAnim);
            track(job, dstAnim);
        } else {
            delete layer.dataset.dshSendMorph;
            layer.textContent = job.text;
            Object.assign(layer.style, {
                left: end.left + "px",
                top: end.top + "px",
                width: end.width + "px",
                height: end.height + "px",
                padding: style.padding,
                borderRadius: style.borderRadius,
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
                fontWeight: style.fontWeight,
                fontStyle: style.fontStyle,
                lineHeight: style.lineHeight,
                letterSpacing: style.letterSpacing,
                color: style.color,
                backgroundColor: style.backgroundColor
            });
            const fromX = job.rect.left - (end.left + padL);
            const fromY = job.rect.top - (end.top + padT);
            const dist = Math.hypot(fromX, fromY);
            flight = Math.round(Math.max(cfg.minFlightMs, Math.min(cfg.maxFlightMs, 330 + dist * .24)));
            job.phase = "flight";
            animation = layer.animate([
                { transform: "translate3d(" + fromX + "px," + fromY + "px,0) scale(.985)",
                    backgroundColor: transparentOf(style.backgroundColor),
                    boxShadow: "0 0 0 rgba(0,0,0,0)", opacity: 1 },
                { backgroundColor: style.backgroundColor,
                    boxShadow: "0 10px 26px rgba(0,0,0,.08)", opacity: 1, offset: .28 },
                { boxShadow: "0 4px 12px rgba(0,0,0,.04)", offset: .75 },
                { transform: "translate3d(0,0,0) scale(1)",
                    backgroundColor: style.backgroundColor,
                    boxShadow: shadow(style.boxShadow), opacity: 1 }
            ], { duration: flight, easing: cfg.easing, fill: "forwards" });
        }
        job.animation = track(job, animation);
        if (job.placeholderTimer != null) view.clearTimeout(job.placeholderTimer);
        job.placeholderTimer = view.setTimeout(() => revealPlaceholder(job, true), Math.round(flight * .55));
        view.clearTimeout(job.timer);
        job.timer = view.setTimeout(() => dispose(job), flight + 140);
        animation.finished.then(() => {
            if (active === job && job.animation === animation) dispose(job);
        }, () => {});
    }
    // The real bubble may not be in the DOM yet. Lift the draft on acceptance
    // anyway, then retarget the same layer the moment the requested bubble exists.
    function launch(job) {
        const cfg = PROFILES.mobile;
        if (job.source !== "native") hideSource(job);
        const layer = makeLayer(job);
        if (!layer.isConnected) doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        const start = job.rect;
        const lift = Math.max(18, Math.min(30, start.height * .55));
        const right = Math.max(2, Math.min(14, (view.innerWidth - start.left - start.width) * .22 + 4));
        const keyframes = [
            { transform: "translate3d(0,0,0) scale(1)", opacity: 1, boxShadow: "0 0 0 rgba(0,0,0,0)" },
            { transform: "translate3d(" + right * .72 + "px," + (-lift * .84) + "px,0) scale(1.04)",
                opacity: 1, boxShadow: "0 12px 28px rgba(0,0,0,.18)", offset: .7 },
            { transform: "translate3d(" + right + "px," + (-lift) + "px,0) scale(1.02)",
                opacity: 1, boxShadow: "0 8px 20px rgba(0,0,0,.12)" }
        ];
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
        const cfg = PROFILES.mobile;
        const end = target.getBoundingClientRect(), start = job.rect;
        if (!validRect(end) || !validRect(start) || typeof target.animate !== "function") return dispose(job);
        const style = view.getComputedStyle(target);
        if (job.source !== "native") hideSource(job);
        const layer = makeLayer(job);
        const existed = layer.isConnected;
        if (!existed) doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        const currentRect = existed ? layer.getBoundingClientRect() : null;
        const current = snapshot(layer);
        cancelLayers(job);
        if (job.target && job.target !== target) job.target.removeAttribute("data-dsh-send-handoff");
        job.target = target;
        job.destination = end;
        target.setAttribute("data-dsh-send-handoff", "");
        job.phase = "flight";
        layer.dataset.dshSendPhase = "flight";
        const startBox = existed && validRect(currentRect) ? currentRect : start;
        const fromX = startBox.left - end.left;
        const fromY = startBox.top - end.top;
        const m = matrix(current.transform);
        const scale = m ? Math.sqrt(m.a * m.a + m.b * m.b) : 1;
        const padL = parseFloat(style.paddingLeft) || 0;
        const padT = parseFloat(style.paddingTop) || 0;
        const padR = parseFloat(style.paddingRight) || 0;
        const padB = parseFloat(style.paddingBottom) || 0;
        const endContentWidth = Math.max(1, end.width - padL - padR);
        const endContentHeight = Math.max(1, end.height - padT - padB);
        const clip = job.sourceSnap?.clipBox;
        const srcContentWidth = Math.max(1, clip?.width || startBox.width);
        const srcVisibleHeight = Math.max(1, clip?.height || startBox.height);
        const needsMorph = Boolean(job.sourceSnap && (
            (Math.abs(srcContentWidth - endContentWidth) > 28 && job.text.length > 16) ||
            endContentHeight > srcVisibleHeight + 24 ||
            (clip?.scrollOffset || 0) > 2
        ));
        // Anchor the layer at the bubble's final position so live scroll
        // tracking only needs to update left/top without restarting the animation.
        layer.style.left = end.left + "px";
        layer.style.top = end.top + "px";
        const flight = Math.max(cfg.minFlightMs, duration);
        let animation;
        if (needsMorph) {
            layer.dataset.dshSendMorph = "true";
            Object.assign(layer.style, {
                width: end.width + "px",
                height: end.height + "px",
                padding: "0px",
                borderRadius: style.borderRadius,
                backgroundColor: style.backgroundColor
            });
            const srcStyle = job.sourceSnap.style;
            const srcView = doc.createElement("div");
            srcView.textContent = job.text;
            Object.assign(srcView.style, {
                position: "absolute",
                left: "0px",
                top: (-(clip?.scrollOffset || 0)) + "px",
                width: srcContentWidth + "px",
                fontFamily: srcStyle.fontFamily,
                fontSize: srcStyle.fontSize,
                fontWeight: srcStyle.fontWeight,
                fontStyle: srcStyle.fontStyle,
                lineHeight: srcStyle.lineHeight,
                letterSpacing: srcStyle.letterSpacing,
                color: srcStyle.color,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                pointerEvents: "none"
            });
            const dstView = doc.createElement("div");
            dstView.textContent = job.text;
            Object.assign(dstView.style, {
                position: "absolute",
                left: padL + "px",
                top: padT + "px",
                width: endContentWidth + "px",
                fontFamily: style.fontFamily,
                fontSize: style.fontSize,
                fontWeight: style.fontWeight,
                fontStyle: style.fontStyle,
                lineHeight: style.lineHeight,
                letterSpacing: style.letterSpacing,
                color: style.color,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                pointerEvents: "none"
            });
            layer.replaceChildren(srcView, dstView);
            animation = layer.animate([
                { transform: "translate3d(" + fromX + "px," + fromY + "px,0) scale(" + scale + ")",
                    width: startBox.width + "px", height: startBox.height + "px",
                    borderRadius: current.borderRadius, backgroundColor: current.backgroundColor,
                    boxShadow: current.boxShadow, opacity: current.opacity },
                { backgroundColor: style.backgroundColor, offset: .28 },
                { height: end.height + "px", boxShadow: "0 8px 22px rgba(0,0,0,.14)", offset: .48 },
                { transform: "translate3d(0,0,0) scale(1)",
                    width: end.width + "px", height: end.height + "px",
                    borderRadius: style.borderRadius, backgroundColor: style.backgroundColor,
                    boxShadow: shadow(style.boxShadow), opacity: 1 }
            ], { duration: flight, easing: cfg.easing, fill: "forwards" });
            const srcAnim = srcView.animate([
                { opacity: 1 },
                { opacity: 0, offset: .25 },
                { opacity: 0 }
            ], { duration: flight, easing: "ease-out", fill: "forwards" });
            const dstAnim = dstView.animate([
                { opacity: 0 },
                { opacity: 0, offset: .28 },
                { opacity: 1, offset: .6 },
                { opacity: 1 }
            ], { duration: flight, easing: "ease-out", fill: "forwards" });
            track(job, srcAnim);
            track(job, dstAnim);
        } else {
            delete layer.dataset.dshSendMorph;
            if (style.fontFamily) layer.style.fontFamily = style.fontFamily;
            if (style.fontWeight) layer.style.fontWeight = style.fontWeight;
            if (style.fontStyle) layer.style.fontStyle = style.fontStyle;
            const arc = Math.min(22, Math.abs(fromY) * .12);
            animation = layer.animate([
                { transform: "translate3d(" + fromX + "px," + fromY + "px,0) scale(" + scale + ")",
                    width: current.width, height: current.height, padding: current.padding,
                    borderRadius: current.borderRadius, backgroundColor: current.backgroundColor,
                    color: current.color, fontSize: current.fontSize, opacity: current.opacity,
                    boxShadow: current.boxShadow },
                { transform: "translate3d(" + (fromX * .45) + "px," + (fromY * .45 - arc) + "px,0) scale(" +
                        (scale + (1 - scale) * .55) + ")", opacity: 1,
                    boxShadow: "0 8px 22px rgba(0,0,0,.14)", offset: .55 },
                { transform: "translate3d(0,0,0) scale(1)",
                    width: end.width + "px", height: end.height + "px", padding: style.padding,
                    borderRadius: style.borderRadius, backgroundColor: style.backgroundColor,
                    color: style.color, fontSize: style.fontSize, opacity: 1,
                    letterSpacing: style.letterSpacing, lineHeight: style.lineHeight,
                    boxShadow: shadow(style.boxShadow) }
            ], { duration: flight, easing: cfg.easing, fill: "forwards" });
        }
        job.animation = track(job, animation);
        if (job.source !== "native") {
            if (job.placeholderTimer != null) view.clearTimeout(job.placeholderTimer);
            job.placeholderTimer = view.setTimeout(() => revealPlaceholder(job, true), Math.round(flight * .55));
        }
        view.clearTimeout(job.timer);
        job.timer = view.setTimeout(() => dispose(job), flight + 140);
        animation.finished.then(() => {
            if (active === job && job.animation === animation) dispose(job);
        }, () => {});
    }
    function admit(sessionId, text, requestId) {
        const job = armed;
        if (!job || job.sessionId !== String(sessionId) || job.text !== normalize(text)) return;
        armed = null;
        if (!enabled() || !requestId || now() - job.at > 900 || !job.root.isConnected) return;
        const cfg = PROFILES[job.profile];
        job.id = String(requestId);
        job.startedAt = now();
        job.budget = job.source === "native" ? cfg.nativeBudget : cfg.budget;
        active = job;
        try {
            if (job.source !== "native") hidePlaceholder(job);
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
            if (target) {
                if (job.profile === "desktop") animateDesktopFlight(job, target);
                else animateToTarget(job, target, job.budget);
            } else if (job.profile === "desktop") {
                job.phase = "waiting";
            } else {
                launch(job);
            }
            if (job.disposed) return;
            function schedule() {
                if (active === job && job.frame == null) job.frame = view.requestAnimationFrame(inspect);
            }
            function inspect() {
                job.frame = null;
                if (active !== job || !enabled() || !job.root.isConnected || doc.hidden) return dispose(job);
                if (job.sourceHidden && compact(job.root.textContent) !== compact(job.text)) revealSource(job);
                const next = find(job);
                if (!next) {
                    if (job.phase === "flight") dispose(job);
                    else schedule(); // also handles the host scrolling the new row into view
                    return;
                }
                if (!job.target) {
                    if (job.profile === "desktop") {
                        animateDesktopFlight(job, next);
                        schedule();
                        return;
                    }
                    // A bubble that arrives while the fallback is almost gone
                    // should simply appear, not make a faint layer swell back up.
                    if (job.phase === "fade" && Number(snapshot(job.layer).opacity) < .35) return dispose(job);
                    animateToTarget(job, next, Math.max(cfg.minFlightMs, job.budget - (now() - job.startedAt)));
                    schedule();
                    return;
                }
                if (next !== job.target) {
                    job.target?.removeAttribute("data-dsh-send-handoff");
                    job.target = next;
                    next.setAttribute("data-dsh-send-handoff", "");
                }
                if (job.phase === "flight" && job.layer && job.target) {
                    const r = job.target.getBoundingClientRect();
                    if (validRect(r) && (Math.abs(r.left - job.destination.left) > .5 || Math.abs(r.top - job.destination.top) > .5)) {
                        job.layer.style.left = r.left + "px";
                        job.layer.style.top = r.top + "px";
                        job.destination = r;
                    }
                    schedule();
                }
            }
            job.observer = new view.MutationObserver(() => {
                if (active !== job || job.disposed) return;
                // Catch the new bubble (and optimistic replacement) before paint
                // whenever possible, so it does not flash in one frame and overlap.
                if (!job.target || !job.target.isConnected) inspect();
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
