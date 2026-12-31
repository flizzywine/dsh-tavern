// A send animation is a view-only handoff. Arm at the actual input submit,
// bind to the host's accepted request id, then let the real user bubble land.
// The lift starts at acceptance; waiting for the bubble to render must not
// leave a silent gap after the native arrow has already launched.
// Never synthesize a user row, intercept a click, or delay submission.
function createTavernSendMotion(view) {
    const doc = view?.document;
    const composerMotion = {
        wrapAt: .65,
        revealAt: .38,
        easing: "cubic-bezier(.25,.08,.2,1)"
    };
    const longDraft = {
        travelMs: 150, openMs: 150, fadeMs: 100
    };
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
            ...composerMotion,
            waitMs: 500,
            scrollWaitMs: 1700,
            minFlightMs: 240,
            maxFlightMs: 240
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
            ...composerMotion,
            waitMs: 650,
            scrollWaitMs: 1700,
            settleMs: 320,
            minFlightMs: 240,
            maxFlightMs: 240,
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
        const clipped = rawRect.height - padT > visHeight + 2 || root.scrollHeight > root.clientHeight + 2;
        const scrollOffset = Math.max(0, visTop - (rawRect.top + padT));
        return {
            style,
            clipBox: { left: visLeft, top: visTop, width: visWidth, height: visHeight, scrollOffset, clipped }
        };
    }
    const painted = color => color && color !== "transparent" && !/^rgba\(.*, 0\)$/.test(color);
    // Snapshot before submit clears Lexical, folds a multiline card or
    // dismisses the IME. A skin may paint the card on its glass underlay.
    function captureComposer(root, raw, card, bounds, clip, draft) {
        const style = view.getComputedStyle(card);
        const before = view.getComputedStyle(card, "::before");
        const painted = color => color && color !== "transparent" && color !== "rgba(0, 0, 0, 0)";
        const face = before.content !== "none" && painted(before.backgroundColor) ? before : style;
        const surface = painted(face.backgroundColor) ? face.backgroundColor :
            style.getPropertyValue("--dsh-dream-skin-composer-base").trim() ||
            style.getPropertyValue("--dsw-specific-input-major").trim();
        const text = measureTextOrigin(root, raw);
        const top = Math.max(bounds.top, clip.top);
        const bottom = Math.min(bounds.bottom, clip.top + clip.height);
        const width = Math.min(clip.width, Math.max(1, text.left + text.width - clip.left));
        const height = Math.min(bottom - top, text.height + Math.max(0, text.top - top));
        // Leave the frame and controls in place. Only borrow the space
        // around the visible text, bounded by the editor and its card.
        const left = Math.max(raw.left, bounds.left, clip.left - 16);
        const right = Math.min(raw.right, bounds.right, clip.left + width + 16);
        const start = Math.max(bounds.top, top - 10);
        const end = Math.min(bottom, top + height + 10);
        return {
            left: clip.left, top, width, height, surface,
            card: { left, top: start, width: right - left, height: end - start,
                radius: style.borderRadius, blur: face.backdropFilter },
            preview: { draft, width: clip.width, offset: clip.scrollOffset + root.scrollTop + top - clip.top,
                clipped: clip.clipped }
        };
    }
    function watchSourceInput(job) {
        if (job.onSourceInput) return;
        job.onSourceInput = () => {
            if (job.rect.preview && compact(job.root.textContent)) return dispose(job);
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
    const clipOpen = "inset(0)";
    const clipClosed = "inset(0 0 100% 0)";
    const clipFromBottom = "inset(100% 0 0 0)";
    const motionShadow = "var(--chip-shadow-color, rgba(0, 0, 0, .14))";
    function shadow(value) {
        return value && value !== "none" ? value : "none";
    }
    function animationProgress(job) {
        return job.animation?.effect?.getComputedTiming?.()?.progress ?? 0;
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
            color: s.color, fontSize: s.fontSize,
            clipPath: s.clipPath && s.clipPath !== "none" ? s.clipPath : clipOpen,
            boxShadow: shadow(s.boxShadow) };
    }
    function restoreClip(job, layer, current, duration) {
        if (current.clipPath === clipOpen || current.clipPath === "inset(0px)") return;
        track(job, layer.animate([
            { clipPath: current.clipPath },
            { clipPath: clipOpen }
        ], { duration, easing: PROFILES[job.profile].easing }));
    }
    function track(job, animation) {
        if (!animation) return null;
        (job.animations ||= new Set()).add(animation);
        const release = () => job.animations?.delete(animation);
        animation.finished.then(release, release);
        return animation;
    }
    function cancelLayers(job) {
        job.shortFlight = null;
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
        job.editorHeight?.cancel();
        job.iconAnimation?.cancel();
        job.liftAnimation?.cancel();
        job.layer?.remove();
        job.target?.removeAttribute("data-dsh-send-handoff");
        job.target?.removeAttribute("data-dsh-send-opening");
        job.bridge?.post("sendRelease");
        if (active === job) active = null;
    }
    function cancel() {
        armed?.bridge?.post("sendRelease");
        armed = null;
        dispose(active);
    }
    function land(job) {
        if (job.destination?.expand && !job.reveal) {
            // Legacy native overlays don't start a fade until sendRelease.
            job.phase = "arrived";
            if (job.target?.isConnected) scheduleOpening(job, job.target, 0);
            return;
        }
        // The host can drop pendingSubmissions before publishing the saved
        // transcript. Keep the last frame through that gap, bounded by timer.
        job.landed = true;
        if (job.target?.isConnected && !job.target.closest('[data-row-key^="pending:"]')) dispose(job);
    }
    function finishNative(request) {
        if (active?.bridge && active.bridge.request === request && !active.reveal) land(active);
        if (armed?.bridge && armed.bridge.request === request) cancel();
    }
    function arm(sessionId, input, source, origin) {
        if (source === "enter") {
            // Keyboard submit responds immediately. Cancel any lingering flight
            // so rapid consecutive Enter sends never stack overlays or hide rows.
            cancel();
            return;
        }
        if (!enabled() || !sessionId || !input?.state?.getSnapshot || !["click", "enter", "native"].includes(source)) return;
        const snapshot = input.state.getSnapshot();
        const text = normalize(snapshot.draft);
        // Attachments, references, commands and templates can change the actual
        // rendered text. Let those use the host's ordinary visual behavior.
        if (!text || text.startsWith("/") || snapshot.phase !== "plain" || snapshot.attachmentIds?.length ||
            snapshot.occurrences?.length || input.draftEditor?.projection?.quotes?.length ||
            input.editor?.isComposing?.()) return;
        const root = input.editor?.getRootElement?.();
        if (!root?.isConnected) return;
        if (source !== "native" && armed?.source === "native" && armed.sessionId === String(sessionId) &&
            armed.text === text && now() - armed.at < 600) return;
        if (source !== "native" && !visible(root)) return;
        cancel();
        const profile = resolveProfile(source);
        if (source === "native" && origin?.bridge) {
            // Use the EditText viewport captured before IME dismissal. The
            // WebView editor underneath is only a single-line draft proxy.
            armed = { sessionId: String(sessionId), text, source, profile, root,
                rect: nativeRect(origin, snapshot.draft) || {}, bridge: origin.bridge, at: now(),
                scheduledReveal: origin.scheduledReveal, followTail: origin.followTail };
            return true;
        }
        const card = root.closest("[data-composer-card]");
        const rawRect = source === "native" ? nativeRect(origin, snapshot.draft) : root.getBoundingClientRect();
        if (!validRect(rawRect)) return;
        const sourceSnap = captureSource(root, rawRect, card, source === "native");
        const rawCardRect = card ? card.getBoundingClientRect() : null;
        const cardRect = validRect(rawCardRect) ? rawCardRect : null;
        let rect = rawRect;
        if (profile === "desktop" || profile === "webview") {
            if (!cardRect) return;
            rect = captureComposer(root, rawRect, card, cardRect, sourceSnap.clipBox, snapshot.draft);
        }
        if (!validRect(rect)) return;
        const candidateButton = (profile === "desktop" || (profile === "mobile" && source === "click"))
            ? card?.querySelector('button[class*="_primary"][aria-busy="false"]')
            : null;
        const button = profile === "desktop"
            ? (candidateButton && !candidateButton.querySelector("svg rect") ? candidateButton : null)
            : candidateButton;
        const scroll = profile === "desktop" ? root.closest("[data-input-scroll]") : null;
        armed = { sessionId: String(sessionId), text, source, profile, root, rect, sourceSnap, button,
            scroll, viewportHeight: scroll?.getBoundingClientRect().height, at: now() };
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
    function holdEditor(job) {
        // The host clears Lexical before the first paint of the pending row.
        // Preserve the actual scroll viewport, including its skin and toolbar.
        if (!job.scroll?.isConnected || job.viewportHeight <= 1.5 * parseFloat(job.sourceSnap.style.lineHeight)) return;
        const minHeight = job.viewportHeight + "px";
        job.editorHeight = job.scroll.animate([{ minHeight }, { minHeight }], { fill: "forwards" });
    }
    function flightRect(job, target) {
        const r = target.getBoundingClientRect();
        if (!job.scroll) return r;
        const pane = target.closest("[data-conversation-scroll]");
        if (!pane) return r;
        // When pinned to the tail, closing a multiline draft moves the
        // entire transcript down. Aim at the settled position from frame 0.
        const remaining = job.editorHeight ? Math.max(0, job.scroll.getBoundingClientRect().height - job.root.getBoundingClientRect().height) : 0;
        const pinned = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 2;
        const top = r.top + (pinned ? Math.min(remaining, pane.scrollTop) : 0);
        // A long message can start far above the visible conversation. Carry
        // only its visible part; never fly the draft to an offscreen origin.
        const crop = Math.max(0, Math.max(0, pane.getBoundingClientRect().top) - top);
        return { left: r.left, top: top + crop, width: r.width, height: r.height - crop, crop };
    }
    function releaseEditor(job, duration) {
        if (!job.editorHeight) return;
        job.editorHeight.cancel();
        job.editorHeight = job.scroll.animate([{ minHeight: job.viewportHeight + "px" }, { minHeight: "0px" }],
            { duration, easing: "cubic-bezier(.35,0,.25,1)" });
    }
    function launchComposer(job, target) {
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
        job.draftText = text.firstChild;
        layer.replaceChildren(clip);
        Object.assign(layer.style, {
            left: card.left + "px", top: card.top + "px", width: card.width + "px", height: card.height + "px",
            padding: (box.top - card.top) + "px 0 0 " + (box.left - card.left) + "px",
            borderRadius: card.radius
        });
        // A multiline editor can collapse as soon as it clears, exposing
        // earlier messages behind the old lines. Keep their original fill.
        const lineHeight = parseFloat(job.sourceSnap.style.lineHeight) || parseFloat(job.sourceSnap.style.fontSize) * 1.2;
        if (!job.editorHeight && box.height > lineHeight * 1.5) {
            layer.style.backgroundColor = box.surface || "Canvas";
            layer.style.backdropFilter = card.blur;
        }
        doc.body.appendChild(layer);
        hideSource(job);
        if (target) {
            takeTarget(job, target);
            if (!job.scroll) return animateCardFlight(job, target);
        }
        // A long draft can take several frames to mount. Start moving the
        // visible slice while waiting, then continue from its painted position.
        if (job.profile === "webview" && box.preview.clipped) {
            const lift = Math.min(90, card.height * .5, Math.max(0, card.top));
            layer.style.boxShadow = "0 5px 15px " + motionShadow;
            job.lift = lift;
            job.liftAnimation = layer.animate([{ transform: "translateY(0)" }, { transform: "translateY(-" + lift + "px)" }],
                { duration: 250, easing: composerMotion.easing, fill: "forwards" });
        }
        job.phase = layer.dataset.dshSendPhase = "waiting";
        const delay = Math.max(0, job.waitMs - (now() - job.startedAt) - 150);
        job.animation = track(job, layer.animate([{ clipPath: clipOpen }, { clipPath: clipClosed }],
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
            boxShadow: "0 6px 18px " + motionShadow, willChange: "transform, clip-path"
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
        const rest = { transform: "translate3d(0,0,0)", boxShadow: "none" };
        if (measured && box.card) {
            const card = box.card, dx = card.left - rect.left, dy = card.top - rect.top;
            Object.assign(rest, {
                transform: "translate3d(" + dx + "px," + dy + "px,0)",
                width: card.width + "px", height: card.height + "px",
                paddingLeft: (parseFloat(layer.style.paddingLeft) - dx) + "px",
                paddingTop: (parseFloat(layer.style.paddingTop) - dy) + "px",
                boxShadow: card.shadow || "0 3px 10px " + motionShadow,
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
    // Pick a landing inside the visible row. If the editor collapses and
    // the row ends at the old caret, leave room to travel before opening.
    function landing(job, target, row) {
        const start = job.rect.preview ? job.rect.card : job.rect;
        if (!validRect(start) || row.height <= start.height + 12) return row;
        const pane = target.closest("[data-conversation-scroll]")?.getBoundingClientRect();
        const top = Math.max(0, pane?.top || 0, row.top);
        const bottom = Math.min(view.innerHeight, pane?.bottom ?? view.innerHeight, row.bottom);
        const last = bottom - start.height;
        // Never flip directions when the reply placeholder changes height.
        // A native editor over the keyboard has room to follow the IME down.
        const below = view.innerHeight - start.top - start.height;
        const down = job.followTail && below > start.height;
        const y = down ? Math.min(last, start.top + start.height)
            : Math.min(start.top - Math.min(150, start.height), last);
        return {
            left: Math.max(0, Math.min(view.innerWidth - start.width, row.right - start.width)),
            top: Math.max(top, y), width: start.width, height: start.height, expand: true
        };
    }
    // Sample the reciprocal on a geometric grid. Adjacent scale values
    // differ by at most 10%, keeping glyph distortion below 0.25% between
    // samples. Even a chapter spanning many screens needs just a few dozen.
    function counterScale(x, y) {
        const offsets = new Set([0, 1]);
        for (const ratio of [x, y]) {
            const steps = Math.ceil(Math.abs(Math.log(ratio)) / Math.log(1.1));
            for (let i = 1; i < steps; i++) offsets.add((ratio ** (1 - i / steps) - ratio) / (1 - ratio));
        }
        return [...offsets].sort((a, b) => a - b).map(offset => {
            const sx = 1 / (x + (1 - x) * offset), sy = 1 / (y + (1 - y) * offset);
            return { offset, transform: "scale(" + sx + "," + sy + ")" };
        });
    }
    function openingFrames(box, row) {
        const dx = box.left + box.width - row.right, dy = box.top + box.height - row.bottom;
        return [
            { transform: "translate(" + dx + "px," + dy + "px) scale(" + box.width / row.width + "," + box.height / row.height + ")" },
            { transform: "translate(0,0) scale(1,1)" }
        ];
    }
    function followOpening(job, box, row) {
        if (!job.surface || Math.abs(row.bottom - job.openingBottom) <= .5) return;
        job.openingBottom = row.bottom;
        job.surface.effect.setKeyframes(openingFrames(box, row));
    }
    // Reveal the actual row, with its own wrapping, clipping and skin. Never
    // stretch a screenshot of a few lines to fill an entire transcript.
    function scheduleOpening(job, target, delay) {
        const box = job.destination, row = target.getBoundingClientRect();
        if (!validRect(row) || typeof target.animate !== "function") return dispose(job);
        const previous = job.reveal;
        job.surface = null;
        // Queue the reveal in the same render commit as the flight. Waiting
        // for animation.finished or a bridge message here can cost an entire
        // React render between landing and the first frame of the real text.
        const timing = { delay, duration: longDraft.openMs, easing: composerMotion.easing };
        const animation = target.animate([{ clipPath: clipFromBottom }, { clipPath: clipOpen }], { ...timing, fill: "backwards" });
        const body = target.firstElementChild;
        if (body && body.classList.contains("dsh-tavern-story-body")) {
            // Grow the real bubble around the bottom line while keeping glyphs
            // at their original size.
            const surface = target.animate(openingFrames(box, row), timing);
            const text = body.animate(counterScale(box.width / row.width, box.height / row.height), timing);
            job.surface = surface;
            job.openingBottom = row.bottom;
            target.setAttribute("data-dsh-send-opening", "");
            for (const part of [surface, text]) {
                if (previous) part.currentTime = previous.currentTime ?? 0;
                track(job, part);
            }
        }
        if (previous) {
            animation.currentTime = previous.currentTime ?? 0;
            previous.cancel();
            job.target?.removeAttribute("data-dsh-send-opening");
        } else if (job.layer) {
            // Retire the preview without dimming the text.
            track(job, job.layer.animate([{ clipPath: clipOpen }, { clipPath: clipClosed }],
                { delay, duration: longDraft.fadeMs, fill: "forwards" }));
        } else if (!delay) {
            job.bridge?.post("sendRelease");
            job.bridge = null;
        }
        job.target?.removeAttribute("data-dsh-send-handoff");
        job.target = target;
        job.reveal = track(job, animation);
        job.openDelay = delay;
        animation.finished.then(() => {
            if (active === job && job.reveal === animation) {
                target.removeAttribute("data-dsh-send-opening");
                land(job);
            }
        }, () => {});
    }
    function sendNativeTarget(job, target) {
        const row = target.getBoundingClientRect();
        if (!validRect(row)) return;
        const r = landing(job, target, row);
        takeTarget(job, target);
        const { left, top, width, height } = r;
        const last = job.destination;
        followOpening(job, r, row);
        if (last && Math.abs(left - last.left) < 1 && Math.abs(top - last.top) < 1 &&
            Math.abs(width - last.width) < 1 && Math.abs(height - last.height) < 1) return;
        const style = view.getComputedStyle(target);
        const rgb = style.backgroundColor.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
        const surface = rgb && painted(style.backgroundColor)
            ? (+rgb[1] << 16) | (+rgb[2] << 8) | +rgb[3] : undefined;
        job.destination = r;
        const scheduled = r.expand && job.scheduledReveal;
        if (scheduled && !job.reveal) scheduleOpening(job, target, longDraft.travelMs);
        if (job.disposed) return;
        job.bridge.post("sendTarget", { left, top, width, height, expand: r.expand,
            scheduled, travelMs: longDraft.travelMs, viewportWidth: view.innerWidth,
            radius: parseFloat(style.borderTopLeftRadius), surface });
    }
    function readyForFlight(job, target, timestamp) {
        // React can mount the bubble below the composer, then scroll it into
        // place in a later commit. A mutation is not a painted frame.
        if (!job.scroll) return true;
        if (timestamp == null) return false;
        const rect = target.getBoundingClientRect();
        const previous = job.sample;
        job.sample = rect;
        job.firstSample ??= timestamp;
        if (!previous) return false;
        return timestamp - job.firstSample >= PROFILES.desktop.settleMs ||
            ["top", "left", "width", "height"].every(key => Math.abs(rect[key] - previous[key]) < 1);
    }
    function rewrap(job, progress) {
        const layer = job.layer, final = job.finalText;
        job.finalText = null;
        if (!job.followBottom || !job.draftText?.isConnected || progress >= 1) return layer.replaceChildren(final);
        // The last visible word can change columns by hundreds of pixels
        // when the bubble is narrower. Carry that line through the reflow.
        const range = doc.createRange();
        function lastGlyph(node) {
            range.setStart(node, node.length - 1);
            range.setEnd(node, node.length);
            return range.getBoundingClientRect();
        }
        const before = lastGlyph(job.draftText);
        const clip = layer.firstChild.getBoundingClientRect();
        layer.replaceChildren(final);
        if (before.top >= clip.bottom || before.bottom <= clip.top) return;
        const text = final.firstChild, after = lastGlyph(text);
        const dx = before.left - after.left, dy = before.top - after.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
        // Locate the start of the new last line without measuring each glyph.
        let lo = 0, hi = text.length - 1;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            range.setStart(text, mid);
            if (range.getBoundingClientRect().top < after.top - 1) lo = mid + 1;
            else hi = mid;
        }
        range.setStart(text, lo);
        const line = doc.createElement("span");
        range.surroundContents(line);
        line.style.position = "relative";
        // Keep the offset on the bubble's timeline. A busy frame during
        // replacement must not leave the last line one frame behind.
        const flight = job.animation;
        const { duration, easing } = flight.effect.getTiming();
        const tail = track(job, line.animate([
            { left: dx + "px", top: dy + "px", offset: progress },
            { left: "0px", top: "0px" }
        ], { duration, easing, fill: "both" }));
        if (flight.startTime != null) tail.startTime = flight.startTime;
        else {
            tail.pause();
            tail.currentTime = flight.currentTime;
        }
    }
    function followDesktopRow(job, rect) {
        // The host may scroll more than once as it swaps the pending row
        // for a saved row and adds the reply. Spread each adjustment over
        // the remaining flight, including changes to the visible height.
        const t = job.animation.currentTime, duration = job.animation.effect.getTiming().duration;
        const previous = job.lastTime ?? 0;
        job.lastTime = t;
        const step = t >= duration ? 1 : 1 - ((duration - t) / (duration - previous)) ** 2;
        for (const key of ["left", "top", "height"]) {
            const delta = rect[key] - job.destination[key];
            if (Math.abs(delta) <= .5) continue;
            job.destination[key] += delta * step;
            job.layer.style[key] = job.destination[key] + "px";
        }
    }
    function travelFrames(job, left, top) {
        // The compositor can be ahead of getBoundingClientRect when a row
        // mounts during a long task. Keep its lift running on transform and
        // add only the remaining distance on the independent translate axis.
        const card = job.rect.card;
        return [{ translate: "0px 0px" },
            { translate: (left - card.left) + "px " + (top - card.top + (job.lift || 0)) + "px" }];
    }
    // Short sentences keep fixed bubble geometry on the flight layer and move by
    // transform only. A counter-transformed inner preview keeps glyphs at scale 1
    // and aligned with the source line on frame 0 and the bubble line at landing.
    // No width/height/padding/minHeight keyframes -> no per-frame layout passes.
    function shortFlightOffsets(sx0, sy0) {
        const offsets = new Set([0, .12, .22, 1]);
        for (const ratio of [sx0, sy0]) {
            const steps = Math.max(8, Math.ceil(Math.abs(Math.log(ratio || 1)) / Math.log(1.04)));
            for (let i = 1; i < steps; i++) offsets.add(i / steps);
        }
        return [...offsets].sort((a, b) => a - b);
    }
    function shortFlightFrames(sf) {
        const outer = [], inner = [];
        const sx0 = sf.start.width / sf.end.width, sy0 = sf.start.height / sf.end.height;
        for (const o of sf.offsets) {
            const sx = sx0 + (1 - sx0) * o, sy = sy0 + (1 - sy0) * o;
            const left = sf.end.left + (sf.start.left - sf.end.left) * (1 - o);
            const top = sf.end.top + (sf.start.top - sf.end.top) * (1 - o);
            const frame = { offset: o, easing: "linear",
                transform: "translate3d(" + (left - sf.end.left) + "px," + (top - sf.end.top) + "px,0) scale(" + sx + "," + sy + ")" };
            if (o === 0) {
                frame.backgroundColor = sf.paint.fromColor;
                frame.borderRadius = sf.paint.fromRadius;
            } else if (o === .12 || o === .22) {
                frame.backgroundColor = sf.paint.surface;
            } else if (o === 1) {
                frame.backgroundColor = sf.paint.toColor;
                frame.borderRadius = sf.paint.toRadius;
            }
            outer.push(frame);
            const qx = (sf.fromGlyph.x + (sf.toGlyph.x - sf.fromGlyph.x) * o - left - sf.ax) / sx - sf.v0x;
            const qy = (sf.fromGlyph.y + (sf.toGlyph.y - sf.fromGlyph.y) * o - top - sf.ay) / sy - sf.v0y;
            inner.push({ offset: o, easing: "linear",
                transform: "translate3d(" + qx + "px," + qy + "px,0) scale(" + (1 / sx) + "," + (1 / sy) + ")" });
        }
        return { outer, inner };
    }
    function launchShortTransformFlight(job, target, style, current) {
        const layer = job.layer, cfg = PROFILES[job.profile], preview = layer.firstElementChild;
        const textEl = job.draftText?.parentElement;
        if (!preview || !textEl || !job.draftText?.isConnected || job.rect.preview.clipped ||
            typeof layer.animate !== "function" || typeof preview.animate !== "function") return false;
        job.liftAnimation?.cancel();
        job.liftAnimation = null;
        const srcStyle = job.sourceSnap?.style || {};
        if (srcStyle.fontFamily !== style.fontFamily || srcStyle.fontSize !== style.fontSize ||
            srcStyle.fontWeight !== style.fontWeight) return false;
        const endPreview = flightRect(job, target);
        if (!validRect(endPreview) || (job.scroll && (endPreview.crop > 0 || job.rect.preview.offset > 0))) return false;
        let targetText = null;
        if (doc.createTreeWalker) targetText = doc.createTreeWalker(target, view.NodeFilter?.SHOW_TEXT ?? 4).nextNode();
        if (!targetText) return false;
        const contentWidth = Math.max(1, endPreview.width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0));
        const srcRange = doc.createRange();
        srcRange.selectNodeContents(job.draftText);
        const srcRect = srcRange.getBoundingClientRect(), srcCount = srcRange.getClientRects().length;
        const dstRange = doc.createRange();
        dstRange.selectNodeContents(targetText);
        const dstCount = dstRange.getClientRects().length;
        const prevLayerCss = layer.style.cssText, prevPreviewCss = preview.style.cssText, prevTextCss = textEl.style.cssText;
        // Trial line count at the bubble's content width. If wrapping differs,
        // fall back to the reflow-once path rather than distorting line breaks.
        Object.assign(preview.style, { position: "absolute", left: "0px", top: "0px", width: contentWidth + "px",
            height: "auto", padding: "0px", margin: "0px", overflow: "visible", boxSizing: "border-box" });
        textEl.style.width = contentWidth + "px";
        layer.style.transform = "none";
        preview.style.transform = "none";
        const fittedCount = (() => { const r = doc.createRange(); r.selectNodeContents(job.draftText); return r.getClientRects().length; })();
        if (!srcCount || srcCount !== dstCount || fittedCount !== srcCount) {
            layer.style.cssText = prevLayerCss;
            preview.style.cssText = prevPreviewCss;
            textEl.style.cssText = prevTextCss;
            return false;
        }
        const originBox = layer.getBoundingClientRect();
        // Collapse the cleared editor in one pass now instead of animating
        // minHeight over every frame of the flight.
        if (job.editorHeight) {
            job.editorHeight.cancel();
            job.editorHeight = null;
        }
        const endBox = flightRect(job, target), r0 = target.getBoundingClientRect();
        if (!validRect(endBox)) {
            layer.style.cssText = prevLayerCss;
            preview.style.cssText = prevPreviewCss;
            textEl.style.cssText = prevTextCss;
            return false;
        }
        const dstRect = dstRange.getBoundingClientRect();
        styleFlightBubble(layer, endBox, style);
        Object.assign(layer.style, { maxWidth: "none", border: style.border, boxShadow: shadow(style.boxShadow),
            backdropFilter: "none", transformOrigin: "0 0", transform: "none", willChange: "transform" });
        Object.assign(preview.style, { position: "absolute", left: "0px", top: "0px", width: contentWidth + "px",
            height: endBox.height + "px", padding: "0px", margin: "0px", overflow: "visible",
            boxSizing: "border-box", flexShrink: "0", transformOrigin: "0 0", transform: "none", willChange: "transform" });
        const pb = preview.getBoundingClientRect(), lb = layer.getBoundingClientRect();
        const gr = (() => { const range = doc.createRange(); range.selectNodeContents(job.draftText); return range.getBoundingClientRect(); })();
        const start = { left: originBox.left, top: originBox.top, width: originBox.width, height: originBox.height };
        const end = { left: endBox.left, top: endBox.top, width: endBox.width, height: endBox.height };
        const sf = {
            start, end,
            fromGlyph: { x: srcRect.left, y: srcRect.top },
            toGlyph: { x: endBox.left + (dstRect.left - r0.left), y: endBox.top + (dstRect.top - r0.top) },
            v0x: pb.left - lb.left, v0y: pb.top - lb.top, ax: gr.left - pb.left, ay: gr.top - pb.top,
            offsets: shortFlightOffsets(start.width / end.width, start.height / end.height),
            paint: { fromColor: current.backgroundColor, fromRadius: current.borderRadius,
                surface: job.rect.surface || "Canvas", toColor: style.backgroundColor, toRadius: style.borderRadius }
        };
        const flight = cfg.minFlightMs;
        const timing = { duration: flight, easing: cfg.easing, fill: "forwards" };
        const frames = shortFlightFrames(sf);
        const animation = layer.animate(frames.outer, timing);
        const innerAnimation = preview.animate(frames.inner, timing);
        sf.innerAnimation = track(job, innerAnimation);
        layer.dataset.dshSendMotion = "transform";
        job.shortFlight = sf;
        job.destination = { left: end.left, top: end.top, height: end.height };
        job.flightEnd = { ...end };
        job.wrapAt = cfg.wrapAt;
        job.finalText = null;
        finishFlight(job, animation, flight);
        return true;
    }
    function followShortFlight(job, rect) {
        const sf = job.shortFlight;
        if (!sf || !sf.innerAnimation || !job.animation) return;
        const prev = sf.end;
        if (Math.abs(rect.left - prev.left) <= .5 && Math.abs(rect.top - prev.top) <= .5 &&
            Math.abs(rect.width - prev.width) <= .5 && Math.abs(rect.height - prev.height) <= .5) return;
        sf.toGlyph = { x: sf.toGlyph.x + (rect.left - prev.left), y: sf.toGlyph.y + (rect.top - prev.top) };
        sf.end = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
        job.layer.style.left = rect.left + "px";
        job.layer.style.top = rect.top + "px";
        job.layer.style.width = rect.width + "px";
        job.layer.style.height = rect.height + "px";
        job.destination = { left: rect.left, top: rect.top, height: rect.height };
        const frames = shortFlightFrames(sf);
        job.animation.effect.setKeyframes(frames.outer);
        sf.innerAnimation.effect.setKeyframes(frames.inner);
    }
    function animateCardFlight(job, target) {
        const layer = job.layer, cfg = PROFILES[job.profile];
        const start = layer.getBoundingClientRect(), end = flightRect(job, target);
        if (!validRect(start) || !validRect(end)) return dispose(job);
        if (job.phase === "waiting" && animationProgress(job) > .5) return dispose(job);
        const current = snapshot(layer);
        const style = view.getComputedStyle(target);
        cancelLayers(job);
        job.phase = layer.dataset.dshSendPhase = "flight";
        if (job.profile === "webview") {
            const box = landing(job, target, end);
            if (box.expand) {
                // Keep the scrolled crop and its line width fixed throughout
                // the flight. Only the real row ever paints the full text.
                job.destination = box;
                job.flightEnd = { ...box };
                // Keep the editor fill until the crossfade. Interpolating
                // skin colors here can flash and forces a repaint on WebView.
                layer.style.willChange = "auto";
                layer.style.backgroundColor = job.rect.surface || "Canvas";
                const remaining = job.liftAnimation
                    ? job.liftAnimation.effect.getTiming().duration - job.liftAnimation.currentTime : 0;
                const duration = Math.max(longDraft.travelMs, remaining);
                const animation = layer.animate(travelFrames(job, box.left, box.top),
                    { duration, easing: cfg.easing, fill: "forwards" });
                restoreClip(job, layer, current, duration);
                finishFlight(job, animation, duration + longDraft.openMs);
                return scheduleOpening(job, target, duration);
            }
            job.liftAnimation?.cancel();
        }
        if (job.rect.preview && launchShortTransformFlight(job, target, style, current)) {
            const duration = job.animation?.effect?.getTiming?.()?.duration;
            if (Number.isFinite(duration)) restoreClip(job, layer, current, duration);
            return;
        }
        job.destination = { left: end.left, top: end.top, height: end.height };
        job.flightEnd = end;
        job.wrapAt = cfg.wrapAt;
        job.finalText = job.text;
        // Preserve the original line breaks until the handoff to the final layout.
        const preview = layer.firstElementChild;
        styleFlightBubble(layer, end, style);
        Object.assign(layer.style, { maxWidth: "none", border: style.border, boxShadow: style.boxShadow });
        const x = start.left - end.left, y = start.top - end.top;
        const distance = Math.hypot(x, y);
        const flight = Math.round(Math.min(cfg.maxFlightMs, cfg.minFlightMs + distance * .2));
        if (job.rect.preview) {
            releaseEditor(job, flight);
            // Both axes use the same easing all the way to the real row.
            // Only the edges finish contracting early, before rewrapping.
            const timing = { duration: flight, easing: cfg.easing, fill: "forwards" };
            const contentWidth = end.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            const ratio = contentWidth / job.rect.width;
            const fit = job.profile === "desktop" ? ratio : Math.max(.8, ratio);
            const followBottom = job.scroll && (end.crop > 0 || job.rect.preview.offset > 0);
            if (fit < .8 || followBottom) {
                // Wide editors can be much wider than the message. Switch
                // to its fixed line width before glyphs shrink by over 16%.
                job.wrapAt = fit < .8 ? cfg.wrapAt * .16 / (1 - fit) : cfg.wrapAt;
                job.finalText = doc.createElement("div");
                job.finalText.style.width = contentWidth + "px";
                job.finalText.textContent = job.text;
                if (followBottom) {
                    // Clip upward from the same moving bottom edge before and
                    // after reflow. A fixed crop would hide the last lines
                    // until the bubble has grown to its final height.
                    Object.assign(layer.style, { display: "flex", flexDirection: "column", justifyContent: "flex-end" });
                    preview.style.flexShrink = job.finalText.style.flexShrink = "0";
                    job.followBottom = true;
                }
            }
            if (fit < .98) {
                // Keep the last characters inside the contracting edge.
                preview.style.transformOrigin = followBottom ? "bottom left" : "top left";
                const fitted = "scale(" + fit + ")";
                track(job, preview.animate([{ transform: "scale(1)" },
                    { transform: fitted, offset: cfg.wrapAt }, { transform: fitted }], timing));
            }
            // Single lines start transparent over the original card, then
            // pick up its material as they leave.
            const surface = job.editorHeight ? style.backgroundColor : job.rect.surface || "Canvas";
            const initialFilter = layer.style.backdropFilter || "none";
            layer.style.backdropFilter = style.backdropFilter;
            const animation = layer.animate([
                { transform: "translate3d(" + x + "px," + y + "px,0)",
                    width: current.width, height: current.height, padding: current.padding,
                    backgroundColor: current.backgroundColor, borderRadius: current.borderRadius,
                    backdropFilter: initialFilter, boxShadow: current.boxShadow, clipPath: current.clipPath },
                { backgroundColor: surface, backdropFilter: job.editorHeight ? "none" : job.rect.card.blur, offset: .12 },
                { backgroundColor: surface, offset: .22 },
                { boxShadow: "0 5px 15px " + motionShadow, offset: .45 },
                { width: end.width + "px", padding: style.padding, offset: cfg.wrapAt },
                { transform: "translate3d(0,0,0)", backgroundColor: style.backgroundColor,
                    borderRadius: style.borderRadius, boxShadow: shadow(style.boxShadow), clipPath: clipOpen }
            ], timing);
            return finishFlight(job, animation, flight);
        }
        const scale = Math.max(.92, Math.min(1.25, start.width / end.width));
        const arc = Math.min(54, distance * .22, Math.max(0, (start.top + end.top) / 2 - 12));
        const from = {
            transform: "translate3d(" + x + "px," + y + "px,0) scale(" + scale + ")",
            backgroundColor: current.backgroundColor, borderRadius: current.borderRadius,
            boxShadow: current.boxShadow, clipPath: current.clipPath
        };
        if (Math.abs(start.height - end.height * scale) > 4) from.height = start.height / scale + "px";
        Object.assign(preview.style, { position: "absolute", left: "0", top: "0", padding: current.padding,
            boxSizing: "border-box", width: start.width + "px", height: start.height + "px",
            transformOrigin: "top left", transform: "scale(" + (1 / scale) + ")" });
        const animation = layer.animate([
            from,
            { transform: "translate3d(" + x * .46 + "px," + (y * .5 - arc) + "px,0) scale(1)",
                boxShadow: "0 8px 20px " + motionShadow, clipPath: clipOpen, offset: .52 },
            { transform: "translate3d(0,0,0) scale(1)", backgroundColor: style.backgroundColor,
                borderRadius: style.borderRadius, boxShadow: shadow(style.boxShadow), clipPath: clipOpen }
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
            { transform: "translate3d(0,0,0) scale(1)", boxShadow: "none" },
            { transform: "translate3d(" + right * .72 + "px," + (-lift * .84) + "px,0) scale(1.04)",
                boxShadow: "0 12px 28px " + motionShadow, offset: .7 },
            { transform: "translate3d(" + right + "px," + (-lift) + "px,0) scale(1.02)",
                boxShadow: "0 8px 20px " + motionShadow }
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
            if (active !== job || job.disposed || job.phase !== "launch") return;
            const fade = layer.animate([{ clipPath: clipOpen }, { clipPath: clipClosed }],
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
                    boxShadow: current.boxShadow, clipPath: current.clipPath },
                { backgroundColor: style.backgroundColor, offset: .28 },
                { height: end.height + "px", boxShadow: "0 8px 22px " + motionShadow, offset: .48 },
                { transform: "translate3d(0,0,0) scale(1)",
                    width: end.width + "px", height: end.height + "px",
                    borderRadius: style.borderRadius, backgroundColor: style.backgroundColor,
                    boxShadow: shadow(style.boxShadow), clipPath: clipOpen }
            ], { duration: flight, easing: cfg.easing, fill: "forwards" });
            const srcAnim = srcView.animate([
                { clipPath: clipOpen },
                { clipPath: clipClosed, offset: .25 },
                { clipPath: clipClosed }
            ], { duration: flight, easing: "ease-out", fill: "forwards" });
            const dstAnim = dstView.animate([
                { clipPath: clipClosed },
                { clipPath: clipClosed, offset: .28 },
                { clipPath: clipOpen, offset: .6 },
                { clipPath: clipOpen }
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
                    color: current.color, fontSize: current.fontSize, clipPath: current.clipPath,
                    boxShadow: current.boxShadow },
                { transform: "translate3d(" + (fromX * .45) + "px," + (fromY * .45 - arc) + "px,0) scale(" +
                        (scale + (1 - scale) * .55) + ")", clipPath: clipOpen,
                    boxShadow: "0 8px 22px " + motionShadow, offset: .55 },
                { transform: "translate3d(0,0,0) scale(1)",
                    width: end.width + "px", height: end.height + "px", padding: style.padding,
                    borderRadius: style.borderRadius, backgroundColor: style.backgroundColor,
                    color: style.color, fontSize: style.fontSize, clipPath: clipOpen,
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
            job.placeholderTimer = view.setTimeout(() => revealPlaceholder(job, true), delay);
        }
        view.clearTimeout(job.timer);
        job.timer = view.setTimeout(() => dispose(job), flight + 500);
        animation.finished.then(() => {
            if (active === job && job.animation === animation && !job.reveal) land(job);
        }, () => {});
    }
    function admit(sessionId, text, requestId) {
        const job = armed;
        if (!job || job.sessionId !== String(sessionId) || job.text !== normalize(text)) return;
        armed = null;
        if (!enabled() || !requestId || now() - job.at > 900 || !job.root.isConnected) return dispose(job);
        const cfg = PROFILES[job.profile];
        job.id = String(requestId);
        job.startedAt = now();
        active = job;
        try {
            holdEditor(job);
            if (job.source !== "native") hidePlaceholder(job);
            if (job.button?.isConnected) {
                const icon = job.button.querySelector("svg");
                job.iconAnimation = icon?.animate?.([
                    { transform: "translateY(0)", clipPath: clipOpen },
                    { transform: "translateY(" + cfg.iconUp + "px)", clipPath: clipClosed, offset: .4 },
                    { transform: "translateY(" + cfg.iconDown + "px)", clipPath: clipClosed, offset: .6 },
                    { transform: "translateY(0)", clipPath: clipOpen }
                ], { duration: cfg.iconDuration, easing: cfg.easing });
            }
            // Folding a scrolled editor and mounting the pending row can
            // take longer than a short draft, especially during IME dismissal.
            const waitForScroll = job.scroll || (job.profile === "webview" && job.rect.preview?.clipped);
            job.waitMs = waitForScroll ? cfg.scrollWaitMs : cfg.waitMs;
            job.timer = view.setTimeout(() => dispose(job), job.bridge ? 2600 : job.waitMs);
            const target = find(job);
            if (job.bridge) {
                hideSource(job);
                if (target) sendNativeTarget(job, target);
            } else if (job.rect.preview) {
                // Leave desktop controls and the sending arrow visible while
                // the editor still shows the draft and no row has mounted.
                if (job.profile !== "desktop" || target || !compact(job.root.textContent)) launchComposer(job, target);
            } else if (job.profile === "native") launchNative(job, target);
            else if (target) animateToTarget(job, target, cfg.budget);
            else launch(job);
            if (job.disposed) return;
            function schedule() {
                if (active === job && job.frame == null) job.frame = view.requestAnimationFrame(inspect);
            }
            function inspect(timestamp) {
                job.frame = null;
                if (active !== job || !enabled() || !job.root.isConnected || doc.hidden) return dispose(job);
                if (job.sourceHidden || (job.rect.preview && job.placeholderHidden)) {
                    const draft = compact(job.root.textContent);
                    if (draft !== compact(job.text)) {
                        if (draft && job.rect.preview) return dispose(job);
                        revealSource(job);
                    }
                }
                // Keep reflow on the animation clock, including frames when
                // neither the pending nor the saved row is mounted.
                const progress = job.flightEnd && job.phase === "flight" ? animationProgress(job) : 1;
                if (job.finalText && progress >= job.wrapAt) rewrap(job, progress);
                const next = find(job);
                if (job.rect.preview && !job.layer) {
                    const draft = compact(job.root.textContent);
                    if (draft && draft !== compact(job.text)) return dispose(job);
                    if (next || !draft) launchComposer(job, next);
                    if (!job.scroll) return schedule();
                }
                if (!next) {
                    // Acknowledgement may retire the pending row a render
                    // before the persisted row mounts. Keep flying to the
                    // last known rect until the same request reappears.
                    job.sample = null;
                    if (job.scroll && job.phase === "flight") job.lastTime = job.animation.currentTime;
                    schedule();
                    return;
                }
                if (job.landed && !next.closest('[data-row-key^="pending:"]')) return dispose(job);
                if (job.phase === "arrived" && !job.reveal) scheduleOpening(job, next, 0);
                if (job.reveal) {
                    if (job.target !== next) scheduleOpening(job, next, job.openDelay);
                    if (job.disposed || job.reveal.currentTime >= job.openDelay) return schedule();
                }
                if (job.bridge) {
                    sendNativeTarget(job, next);
                    schedule();
                    return;
                }
                if ((job.profile === "native" || job.rect.preview) && job.phase !== "flight") {
                    takeTarget(job, next);
                    if (job.phase === "waiting" && readyForFlight(job, next, timestamp)) animateCardFlight(job, next);
                    schedule();
                    return;
                }
                if (!job.target) {
                    // Avoid reopening a preview that has nearly finished closing.
                    if (job.phase === "fade" && animationProgress(job) > .65) return dispose(job);
                    if (job.phase === "waiting" && animationProgress(job) > .5) return dispose(job);
                    animateToTarget(job, next, Math.max(cfg.minFlightMs, cfg.budget - (now() - job.startedAt)));
                    schedule();
                    return;
                }
                takeTarget(job, next);
                if (job.phase === "flight" && job.layer && job.target) {
                    const r = flightRect(job, job.target);
                    if (job.shortFlight && validRect(r)) followShortFlight(job, r);
                    else if (job.scroll && validRect(r)) followDesktopRow(job, r);
                    else if (validRect(r)) {
                        // Early scroll corrections should move the destination,
                        // not yank the bubble away from the input field.
                        const anchor = job.flightEnd || r;
                        const dest = job.destination.expand ? landing(job, next, r) : r;
                        const left = anchor.left + (dest.left - anchor.left) * progress;
                        let top = anchor.top + (dest.top - anchor.top) * progress;
                        // A late follow-tail scroll can shift the row by a full
                        // line. Spread that correction over the remaining frames.
                        if (job.rect.preview && progress > .5) {
                            const t = job.animation.currentTime;
                            const duration = job.animation.effect.getTiming().duration;
                            if (!job.correction && Math.abs(top - job.destination.top) > 12) {
                                job.correction = { from: job.destination.top, at: t };
                            }
                            if (job.correction) {
                                const { from, at } = job.correction;
                                const span = Math.min(96, duration - at);
                                const k = span > 0 ? Math.min(1, (t - at) / span) : 1;
                                top = from + (top - from) * k;
                                if (k >= 1) job.correction = null;
                            }
                        }
                        if (Math.abs(left - job.destination.left) > .5 || Math.abs(top - job.destination.top) > .5) {
                            if (job.destination.expand) {
                                job.animation.effect.setKeyframes(travelFrames(job, dest.left, top));
                            } else {
                                job.layer.style.left = left + "px";
                                job.layer.style.top = top + "px";
                            }
                            Object.assign(job.destination, { left, top });
                        }
                        followOpening(job, dest, r);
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
                attributeFilter: ["data-row-key", "data-dsh-send-request", "data-dsh-send-session", "data-story-held", "data-story-phase", "hidden"] });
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
    return { arm, admit, install, enabled, cancel, finishNative };
}
const tavernSendMotion = createTavernSendMotion(typeof window !== "undefined" ? window : null);
