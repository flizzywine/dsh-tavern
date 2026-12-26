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
            minFlightMs: 150,
            easing: "cubic-bezier(.2,.75,.23,1)",
            launchEasing: "cubic-bezier(.2,.75,.23,1)",
            iconDuration: 170,
            iconUp: -14,
            iconDown: 10,
            initialRadius: "8px"
        },
        webview: {
            waitMs: 500,
            wrapAt: .65,
            revealAt: .38,
            minFlightMs: 345,
            maxFlightMs: 435,
            easing: "cubic-bezier(.25,.08,.2,1)"
        },
        native: {
            launchMs: 220,
            wrapAt: .3,
            holdMs: 260,
            fadeMs: 150,
            waitMs: 850,
            minFlightMs: 300,
            maxFlightMs: 365,
            easing: "cubic-bezier(.32,.06,.24,1)"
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
        if (source === "native") return "native";
        if (view.DshTavernNative) return "webview";
        if (source === "click" && lastPointer && now() - lastPointer.at < 1500) {
            if (lastPointer.type === "mouse") return "desktop";
            if (lastPointer.type === "touch") return "mobile";
        }
        return !view.matchMedia?.("(pointer: coarse)").matches
            ? "desktop"
            : "mobile";
    }
    function transparentOf(color) {
        const m = String(color || "").match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*[\d.]+)?\s*\)$/);
        return m ? "rgba(" + m[1] + ", " + m[2] + ", " + m[3] + ", 0)" : "transparent";
    }
    function measureTextOrigin(root, rootRect) {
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
    // Snapshot before submit clears Lexical, folds a multiline card or
    // dismisses the IME. A skin may paint the card on its glass underlay.
    function captureWebView(root, raw, card, bounds, clip, draft) {
        const style = view.getComputedStyle(card);
        const before = view.getComputedStyle(card, "::before");
        const painted = color => color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)";
        const face = before.content !== "none" && painted(before.backgroundColor) ? before : style;
        const surface = painted(face.backgroundColor) ? face.backgroundColor :
            style.getPropertyValue("--dsh-dream-skin-composer-base").trim() ||
            style.getPropertyValue("--dsw-specific-input-major").trim();
        const shadow = [style.boxShadow !== "none" && style.boxShadow,
            face === before && before.boxShadow !== "none" && before.boxShadow,
            parseFloat(style.borderTopWidth) && "inset 0 0 0 " + style.borderTopWidth + " " + style.borderTopColor
        ].filter(Boolean).join(", ") || "none";
        const text = measureTextOrigin(root, raw);
        const top = Math.max(bounds.top, clip.top);
        const bottom = Math.min(bounds.bottom, clip.top + clip.height);
        const width = Math.min(clip.width, Math.max(1, text.left + text.width - clip.left));
        const height = Math.min(bottom - top, text.height + Math.max(0, text.top - top));
        return {
            left: clip.left, top, width, height, surface,
            card: { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height,
                radius: style.borderRadius, shadow, blur: face.backdropFilter },
            preview: { draft, width: clip.width, offset: clip.scrollOffset + root.scrollTop + top - clip.top }
        };
    }
    function watchSourceInput(job) {
        if (job.onSourceInput) return;
        job.onSourceInput = () => {
            if (job.profile === "webview" && compact(job.root.textContent)) return dispose(job);
            revealSource(job);
            revealPlaceholder(job, false);
        };
        job.root.addEventListener("input", job.onSourceInput, { capture: true });
    }
    function hideSource(job) {
        if (!job?.root?.isConnected || job.sourceHidden) return;
        if (compact(job.root.textContent) !== compact(job.text)) return;
        watchSourceInput(job);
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
        watchSourceInput(job);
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
    function nativeRect(origin, draft) {
        if (!origin || !Number.isFinite(origin.viewportWidth) || origin.viewportWidth <= 0) return null;
        const scale = view.innerWidth / origin.viewportWidth;
        const rect = box => ({ left: box.left * scale, top: box.top * scale,
            width: box.width * scale, height: box.height * scale });
        const r = rect(origin);
        if (Number.isInteger(origin.surface)) r.surface = "#" + origin.surface.toString(16).padStart(6, "0");
        if (validRect(origin.card)) r.card = { ...rect(origin.card), radius: origin.card.radius * scale + "px" };
        if (origin.layout?.lines?.length) r.layout = { ...origin.layout, scale, draft };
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
        job.cardAnimation?.cancel();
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
        const rawRect = source === "native" ? nativeRect(origin, snapshot.draft) : root.getBoundingClientRect();
        if (!validRect(rawRect)) return;
        const sourceSnap = captureSource(root, rawRect, card, source === "native");
        const rawCardRect = card ? card.getBoundingClientRect() : null;
        const cardRect = validRect(rawCardRect) ? rawCardRect : null;
        let rect = rawRect;
        if (profile === "desktop") rect = measureTextOrigin(root, rawRect);
        if (profile === "webview") {
            if (!cardRect) return;
            rect = captureWebView(root, rawRect, card, cardRect, sourceSnap.clipBox, snapshot.draft);
        }
        if (!validRect(rect)) return;
        const candidateButton = (profile === "desktop" || (profile === "mobile" && source === "click"))
            ? card?.querySelector('button[class*="_primary"][aria-busy="false"]')
            : null;
        const button = profile === "desktop"
            ? (candidateButton && !candidateButton.querySelector("svg rect") ? candidateButton : null)
            : candidateButton;
        armed = { sessionId: String(sessionId), text, source, profile, root, rect, sourceSnap, card, button, at: now() };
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
    function styleFlightBubble(layer, end, style) {
        Object.assign(layer.style, {
            left: end.left + "px", top: end.top + "px",
            width: end.width + "px", height: end.height + "px",
            padding: style.padding, borderRadius: style.borderRadius,
            backgroundColor: style.backgroundColor, color: style.color,
            fontFamily: style.fontFamily, fontWeight: style.fontWeight, fontStyle: style.fontStyle,
            fontSize: style.fontSize, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing
        });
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
        takeTarget(job, target);
        job.destination = end;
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
            styleFlightBubble(layer, end, style);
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
        finishFlight(job, animation, flight);
    }
    // Each SVG baseline is the one drawn by EditText, in physical pixels.
    // Keep the original UTF-16 offsets (including leading whitespace) until
    // the native field has faded out. A scrolled draft may start mid-line.
    function nativeTextPreview(layer, box) {
        const { lines, fontSize, color, clipTop, clipBottom, scale, draft } = box.layout;
        const left = Math.min(...lines.map(line => line.left));
        const width = Math.max(...lines.map(line => line.left + line.width)) - left;
        const height = clipBottom - clipTop;
        if (!(width > 0 && height > 0)) return false;
        const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", [left, clipTop, width, height].join(" "));
        Object.assign(svg.style, { display: "block", width: width * scale + "px", height: height * scale + "px",
            overflow: "hidden", font: fontSize + "px sans-serif", whiteSpace: "pre",
            fill: "#" + color.toString(16).padStart(6, "0") });
        for (const line of lines) {
            const run = doc.createElementNS(svg.namespaceURI, "text");
            run.setAttribute("x", line.left);
            run.setAttribute("y", line.baseline);
            run.setAttribute("textLength", line.width);
            run.setAttribute("lengthAdjust", "spacingAndGlyphs");
            run.textContent = draft.slice(line.start, line.end);
            svg.appendChild(run);
        }
        layer.replaceChildren(svg);
        Object.assign(layer.style, {
            left: box.left + left * scale - 14 + "px", top: box.top + clipTop * scale - 6 + "px",
            width: width * scale + 28 + "px", height: height * scale + 12 + "px", padding: "6px 14px"
        });
        return true;
    }
    // Older APKs only report the bounds of the entire field.
    function estimatedNativePreview(layer, box) {
        const left = Math.max(4, box.left - 14);
        const lines = Math.max(1, Math.min(4, Math.floor((box.height - 20) / 24)));
        const preview = doc.createElement("span");
        preview.append(layer.firstChild);
        Object.assign(preview.style, { display: "-webkit-box", webkitBoxOrient: "vertical",
            webkitLineClamp: String(lines), overflow: "hidden" });
        layer.appendChild(preview);
        Object.assign(layer.style, {
            left: left + "px", width: "max-content", height: "auto",
            maxWidth: Math.min(box.width + 28, view.innerWidth * .82, view.innerWidth - left - 8) + "px",
            padding: "10px 14px", fontSize: "17px", lineHeight: "24px"
        });
    }
    function revealWebViewCard(job, delay) {
        job.cardAnimation?.cancel();
        job.cardAnimation = job.card.animate([{ opacity: 0 }, { opacity: 1 }],
            { delay, duration: 150, fill: "backwards" });
    }
    function launchWebView(job, target) {
        const layer = makeLayer(job), box = job.rect, card = box.card;
        // Keep the original line width behind the visible crop. Changing
        // card width must not reflow the draft or reset it to the first line.
        const clip = doc.createElement("div"), text = doc.createElement("div");
        text.textContent = box.preview.draft;
        Object.assign(text.style, job.sourceSnap.style, {
            padding: "0", width: box.preview.width + "px",
            transform: "translateY(" + (-box.preview.offset) + "px)"
        });
        Object.assign(clip.style, { overflow: "hidden", width: box.width + "px", height: box.height + "px" });
        clip.appendChild(text);
        layer.replaceChildren(clip);
        Object.assign(layer.style, {
            left: card.left + "px", top: card.top + "px", width: card.width + "px", height: card.height + "px",
            padding: (box.top - card.top) + "px 0 0 " + (box.left - card.left) + "px",
            backgroundColor: box.surface || "Canvas", borderRadius: card.radius,
            boxShadow: card.shadow, backdropFilter: card.blur
        });
        doc.body.appendChild(layer);
        hideSource(job);
        if (target) {
            takeTarget(job, target);
            return animateCardFlight(job, target);
        }
        // Until the row exists there is no reliable direction. Keep the
        // submitted card in place, then crossfade back if no row arrives.
        job.phase = layer.dataset.dshSendPhase = "waiting";
        const delay = PROFILES.webview.waitMs - 150;
        revealWebViewCard(job, delay);
        job.animation = track(job, layer.animate([{ opacity: 1 }, { opacity: 0 }],
            { delay, duration: 150, fill: "forwards" }));
    }
    function launchNative(job, target) {
        const cfg = PROFILES[job.profile], box = job.rect;
        const layer = makeLayer(job);
        const measured = box.layout && nativeTextPreview(layer, box);
        if (!measured) estimatedNativePreview(layer, box);
        Object.assign(layer.style, {
            borderRadius: "22px",
            backgroundColor: box.surface || "Canvas",
            boxShadow: "0 6px 18px rgba(0,0,0,.13)", willChange: "transform, opacity"
        });
        doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        const rect = layer.getBoundingClientRect();
        if (!measured) layer.style.top = box.top + Math.max(0, (Math.min(box.height, 116) - rect.height) / 2) + "px";
        const lift = Math.max(0, Math.min(34, rect.top - 12));
        const right = Math.max(0, Math.min(12, view.innerWidth - rect.right - 8));
        hideSource(job);
        if (target) takeTarget(job, target);
        job.phase = layer.dataset.dshSendPhase = "launch";
        // Inverse padding keeps the text still as the card contracts.
        // Keep its original fill through the lift, even if the row is late.
        const rest = { transform: "translate3d(0,0,0)", boxShadow: "0 0 0 rgba(0,0,0,0)" };
        if (measured && box.card) {
            const card = box.card, dx = card.left - rect.left, dy = card.top - rect.top;
            Object.assign(rest, {
                transform: "translate3d(" + dx + "px," + dy + "px,0)",
                width: card.width + "px", height: card.height + "px",
                paddingLeft: (parseFloat(layer.style.paddingLeft) - dx) + "px",
                paddingTop: (parseFloat(layer.style.paddingTop) - dy) + "px",
                boxShadow: card.shadow || "0 3px 10px rgba(0,0,0,.09)",
                borderRadius: card.radius
            });
        }
        layer.style.transform = "translate3d(" + right + "px," + (-lift) + "px,0)";
        const animation = layer.animate([
            rest,
            { ...rest, offset: .32, easing: "cubic-bezier(.35,0,.32,1)" },
            { transform: layer.style.transform }
        ], { duration: cfg.launchMs, fill: "backwards" });
        waitForTarget(job, animation);
    }
    function takeTarget(job, target) {
        if (job.target === target) return;
        job.target?.removeAttribute("data-dsh-send-handoff");
        job.target = target;
        target.setAttribute("data-dsh-send-handoff", "");
    }
    function animateCardFlight(job, target) {
        const layer = job.layer, cfg = PROFILES[job.profile];
        const start = layer.getBoundingClientRect(), end = target.getBoundingClientRect();
        const current = snapshot(layer);
        if (!validRect(start) || !validRect(end) || Number(current.opacity) < .5) return dispose(job);
        const style = view.getComputedStyle(target);
        cancelLayers(job);
        job.phase = layer.dataset.dshSendPhase = "flight";
        job.destination = end;
        job.flightEnd = end;
        // Preserve the original line breaks until the handoff to the final layout.
        const preview = layer.firstElementChild;
        styleFlightBubble(layer, end, style);
        Object.assign(layer.style, { maxWidth: "none", border: style.border, boxShadow: style.boxShadow });
        const x = start.left - end.left, y = start.top - end.top;
        const distance = Math.hypot(x, y);
        const flight = Math.round(Math.min(cfg.maxFlightMs, cfg.minFlightMs + distance * .2));
        if (job.profile === "webview") {
            // Both axes use the same easing all the way to the real row.
            // Only the edges finish contracting early, before rewrapping.
            const timing = { duration: flight, easing: cfg.easing, fill: "forwards" };
            const contentWidth = end.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const fit = Math.max(.8, contentWidth / job.rect.width);
            if (fit < .98) {
                // Keep the last characters inside the contracting edge.
                preview.style.transformOrigin = "top left";
                const fitted = "scale(" + fit + ")";
                track(job, preview.animate([{ transform: "scale(1)" },
                    { transform: fitted, offset: cfg.wrapAt }, { transform: fitted }], timing));
            }
            layer.style.backdropFilter = style.backdropFilter;
            const animation = layer.animate([
                { transform: "translate3d(" + x + "px," + y + "px,0)",
                    width: current.width, height: current.height, padding: current.padding,
                    backgroundColor: current.backgroundColor, borderRadius: current.borderRadius,
                    backdropFilter: job.rect.card.blur, boxShadow: current.boxShadow },
                { backgroundColor: current.backgroundColor, offset: .22 },
                { boxShadow: "0 5px 15px rgba(0,0,0,.12)", offset: .45 },
                { width: end.width + "px", padding: style.padding, offset: cfg.wrapAt },
                { transform: "translate3d(0,0,0)", backgroundColor: style.backgroundColor,
                    borderRadius: style.borderRadius, boxShadow: shadow(style.boxShadow) }
            ], timing);
            return finishFlight(job, animation, flight);
        }
        const scale = Math.max(.92, Math.min(1.25, start.width / end.width));
        const arc = Math.min(54, distance * .22, Math.max(0, (start.top + end.top) / 2 - 12));
        const from = {
            transform: "translate3d(" + x + "px," + y + "px,0) scale(" + scale + ")",
            backgroundColor: current.backgroundColor, borderRadius: current.borderRadius,
            boxShadow: current.boxShadow, opacity: current.opacity
        };
        if (Math.abs(start.height - end.height * scale) > 4) from.height = start.height / scale + "px";
        Object.assign(preview.style, { position: "absolute", left: "0", top: "0", padding: current.padding,
            boxSizing: "border-box", width: start.width + "px", height: start.height + "px",
            transformOrigin: "top left", transform: "scale(" + (1 / scale) + ")" });
        const animation = layer.animate([
            from,
            { transform: "translate3d(" + x * .46 + "px," + (y * .5 - arc) + "px,0) scale(1)",
                boxShadow: "0 8px 20px rgba(0,0,0,.16)", opacity: 1, offset: .52 },
            { transform: "translate3d(0,0,0) scale(1)", backgroundColor: style.backgroundColor,
                borderRadius: style.borderRadius, boxShadow: shadow(style.boxShadow), opacity: 1 }
        ], { duration: flight, easing: cfg.easing, fill: "forwards" });
        finishFlight(job, animation, flight);
    }
    // The real bubble may not be in the DOM yet. Lift the draft on acceptance
    // anyway, then retarget the same layer the moment the requested bubble exists.
    function launch(job) {
        const cfg = PROFILES.mobile;
        hideSource(job);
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
        waitForTarget(job, animation);
    }
    function waitForTarget(job, animation) {
        const cfg = PROFILES[job.profile], layer = job.layer;
        job.animation = track(job, animation);
        animation.finished.then(() => {
            if (active !== job || job.phase !== "launch") return;
            const fade = layer.animate([{ opacity: 1 }, { opacity: 0 }],
                { delay: cfg.holdMs || 0, duration: cfg.fadeMs, easing: "ease-out", fill: "forwards" });
            job.phase = layer.dataset.dshSendPhase = cfg.holdMs ? "waiting" : "fade";
            job.animation = track(job, fade);
            fade.finished.then(() => {
                if (active === job && job.animation === fade) dispose(job);
            }, () => {});
        }, () => {});
    }
    function animateToTarget(job, target, duration) {
        const cfg = PROFILES.mobile;
        const end = target.getBoundingClientRect(), start = job.rect;
        if (!validRect(end) || !validRect(start) || typeof target.animate !== "function") return dispose(job);
        const style = view.getComputedStyle(target);
        hideSource(job);
        const layer = makeLayer(job);
        const existed = layer.isConnected;
        if (!existed) doc.body.appendChild(layer);
        if (typeof layer.animate !== "function") return dispose(job);
        const currentRect = existed ? layer.getBoundingClientRect() : null;
        const current = snapshot(layer);
        cancelLayers(job);
        takeTarget(job, target);
        job.destination = end;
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
        finishFlight(job, animation, flight);
    }
    function finishFlight(job, animation, flight) {
        job.animation = track(job, animation);
        if (job.placeholderHidden) {
            if (job.placeholderTimer != null) view.clearTimeout(job.placeholderTimer);
            const delay = Math.round(flight * (PROFILES[job.profile].revealAt ?? .55));
            if (job.profile === "webview") revealWebViewCard(job, delay);
            job.placeholderTimer = view.setTimeout(() => revealPlaceholder(job, true), delay);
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
            if (job.profile === "webview") {
                launchWebView(job, target);
            } else if (job.profile === "native") {
                launchNative(job, target);
            } else if (target) {
                if (job.profile === "desktop") animateDesktopFlight(job, target);
                else animateToTarget(job, target, cfg.budget);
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
                if (job.sourceHidden || job.cardAnimation?.playState === "running") {
                    const draft = compact(job.root.textContent);
                    if (draft !== compact(job.text)) {
                        if (draft && job.cardAnimation) return dispose(job);
                        revealSource(job);
                    }
                }
                const next = find(job);
                if (!next) {
                    if (job.phase === "flight") dispose(job);
                    else schedule(); // also handles the host scrolling the new row into view
                    return;
                }
                if ((job.profile === "native" || job.profile === "webview") && job.phase !== "flight") {
                    takeTarget(job, next);
                    if (job.phase === "waiting") animateCardFlight(job, next);
                    schedule();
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
                    animateToTarget(job, next, Math.max(cfg.minFlightMs, cfg.budget - (now() - job.startedAt)));
                    schedule();
                    return;
                }
                takeTarget(job, next);
                if (job.phase === "flight" && job.layer && job.target) {
                    const r = job.target.getBoundingClientRect();
                    if (validRect(r)) {
                        // Early scroll corrections should move the destination,
                        // not yank the bubble away from the input field.
                        const anchor = job.flightEnd || r;
                        const progress = job.flightEnd ? job.animation.effect.getComputedTiming().progress ?? 0 : 1;
                        // Switch wrapping once, in motion. Fading the two
                        // layouts over each other makes the glyphs double.
                        if (job.flightEnd && progress >= cfg.wrapAt && job.layer.firstElementChild) job.layer.textContent = job.text;
                        const left = anchor.left + (r.left - anchor.left) * progress;
                        const top = anchor.top + (r.top - anchor.top) * progress;
                        if (Math.abs(left - job.destination.left) > .5 || Math.abs(top - job.destination.top) > .5) {
                            job.layer.style.left = left + "px";
                            job.layer.style.top = top + "px";
                            job.destination = { left, top };
                        }
                    }
                    schedule();
                }
            }
            job.observer = new view.MutationObserver(() => {
                if (active !== job || job.disposed) return;
                // Catch the new bubble (and optimistic replacement) before paint
                // whenever possible, so it does not flash in one frame and overlap.
                if (!job.target || !job.target.isConnected) {
                    if (job.frame != null) view.cancelAnimationFrame(job.frame);
                    inspect();
                } else schedule();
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
