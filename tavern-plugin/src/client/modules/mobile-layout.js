// 与 dsh-web-mobile 的抽屉断点一致；触屏笔记本不应仅因 coarse pointer 变成手机布局。
// 宿主的插槽使用 display:contents 包装；它不占空间，但仍参与 CSS / DOM 选择器匹配。
const TAVERN_HEADER_SELECTOR = '[data-slot="conversation.header"] > header, [data-phase] > header';
const TAVERN_MOBILE_QUERY = DSH_TABLET_MEDIA_QUERY;
function narrowLayout() { return typeof window.matchMedia === "function" && window.matchMedia(TAVERN_MOBILE_QUERY).matches; }
// 布局视口与可视区之间差这么多就算键盘已经把页面顶上去；小于它只是取整或宿主安全区误差。
const TAVERN_KEYBOARD_INSET_MIN = 8;
// 焦点进出后自己刷这么多毫秒的帧：安卓输入法动画约 250ms，留出首尾事件的余量。
const TAVERN_KEYBOARD_SETTLE_MS = 450;
// 当系统或 ROM 未逐帧上报 WindowInsetsAnimation 而是一次跳变时，用轻量 GPU 位移缓动补齐手感（参考 dsh-go）。
const TAVERN_IME_EASE_MS = 220;
// 移动端输入框单行→多行切换的回滞余量（px）：展开变宽后，文字须明显短于单行窄列宽度才收起，避免临界字数来回抖动。
const TAVERN_MOBILE_COMPOSER_HYSTERESIS_PX = 20;
const TAVERN_MOBILE_COMPOSER_INPUT_SELECTOR = '[data-composer-input], [contenteditable="true"], textarea';
const TAVERN_MOBILE_COMPOSER_SCROLL_SELECTOR = '[data-input-scroll], [class*="_scroll"]';
const TAVERN_MOBILE_COMPOSER_BLOCK_TAGS = new Set(["P", "DIV", "LI", "BLOCKQUOTE", "PRE", "H1", "H2", "H3", "H4", "H5", "H6"]);

function inspectComposerDraft(input) {
    if (!input) return { isEmpty: true, explicitMulti: false, text: "", isTextarea: false };
    const tag = String(input.tagName || "").toUpperCase();
    if (tag === "TEXTAREA") {
        const raw = String(input.value || "").replace(/\r\n?/g, "\n");
        const stripped = raw.replace(/[\u200B\uFEFF]/g, "");
        const explicitMulti = stripped.includes("\n");
        const isEmpty = !explicitMulti && stripped.trim().length === 0;
        return { isEmpty, explicitMulti, text: stripped, isTextarea: true };
    }
    const raw = String(input.textContent || "").replace(/\r\n?/g, "\n");
    const stripped = raw.replace(/[\u200B\uFEFF]/g, "");
    let blockCount = 0;
    const children = input.children;
    if (children) {
        for (let i = 0; i < children.length; i += 1) {
            if (TAVERN_MOBILE_COMPOSER_BLOCK_TAGS.has(String(children[i].tagName || "").toUpperCase())) blockCount += 1;
        }
    }
    let hasExplicitBreak = false;
    if (typeof input.querySelectorAll === "function") {
        const brs = input.querySelectorAll("br");
        if (brs.length >= 2) {
            hasExplicitBreak = true;
        } else if (brs.length === 1) {
            const br = brs[0];
            const isTrailingSentinel = br.classList && br.classList.contains("ProseMirror-trailingBreak");
            const hasNextSibling = Boolean(br.nextSibling && String(br.nextSibling.textContent || "").replace(/[\u200B\uFEFF]/g, "").length > 0);
            if (!isTrailingSentinel && hasNextSibling) hasExplicitBreak = true;
        }
    }
    const explicitMulti = blockCount >= 2 || hasExplicitBreak || stripped.replace(/\n+$/, "").includes("\n");
    const isEmpty = !explicitMulti && stripped.replace(/\u00A0/g, " ").trim().length === 0 && blockCount <= 1;
    return { isEmpty, explicitMulti, text: stripped, isTextarea: false };
}

function measureContentEditableTextBounds(doc, input) {
    if (!doc || typeof doc.createTreeWalker !== "function" || typeof doc.createRange !== "function") return null;
    const showText = (doc.defaultView && doc.defaultView.NodeFilter ? doc.defaultView.NodeFilter.SHOW_TEXT : 4);
    const walker = doc.createTreeWalker(input, showText);
    let firstNode = null, lastNode = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (String(node.nodeValue || "").replace(/[\u200B\uFEFF]/g, "").length === 0) continue;
        if (!firstNode) firstNode = node;
        lastNode = node;
    }
    if (!firstNode || !lastNode) return null;
    const range = doc.createRange();
    range.setStart(firstNode, 0);
    range.setEnd(lastNode, lastNode.nodeValue.length);
    const rects = typeof range.getClientRects === "function" ? range.getClientRects() : null;
    if (rects && rects.length > 0) {
        let minTop = Infinity, maxBottom = -Infinity, minLeft = Infinity, maxRight = -Infinity, count = 0;
        for (let i = 0; i < rects.length; i += 1) {
            const r = rects[i];
            if (!(r.width > 0 || r.height > 0)) continue;
            if (r.top < minTop) minTop = r.top;
            if (r.bottom > maxBottom) maxBottom = r.bottom;
            if (r.left < minLeft) minLeft = r.left;
            if (r.right > maxRight) maxRight = r.right;
            count += 1;
        }
        if (count > 0) return { width: Math.max(0, maxRight - minLeft), height: Math.max(0, maxBottom - minTop) };
    }
    const rect = range.getBoundingClientRect();
    return rect && (rect.width > 0 || rect.height > 0) ? { width: rect.width, height: rect.height } : null;
}

function measurePlainTextWidth(doc, text, style, fontSize) {
    if (!text) return 0;
    try {
        const canvas = doc && typeof doc.createElement === "function" ? doc.createElement("canvas") : null;
        const ctx = canvas && typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
        if (ctx) {
            ctx.font = (style && style.font) || `${(style && style.fontWeight) || "400"} ${fontSize}px ${(style && style.fontFamily) || "sans-serif"}`;
            return ctx.measureText(text).width;
        }
    } catch (_) {}
    return text.length * fontSize;
}

function estimateCompactTextWidth(card, padX) {
    if (!card || typeof card.getBoundingClientRect !== "function" || typeof card.querySelector !== "function") return 0;
    const cardRect = card.getBoundingClientRect();
    if (!(cardRect.width > 0)) return 0;
    const tools = card.querySelector('[class*="_tools"]');
    const trailing = card.querySelector('[class*="_trailing"]');
    const toolsW = tools && typeof tools.getBoundingClientRect === "function" ? tools.getBoundingClientRect().width : 0;
    const trailingW = trailing && typeof trailing.getBoundingClientRect === "function" ? trailing.getBoundingClientRect().width : 0;
    // 扣除左右工具列、卡片水平内边距（10px）、列间距（4px）及输入内边距。
    return Math.max(48, cardRect.width - toolsW - trailingW - 14 - padX);
}

function createComposerMultilineController(doc, view, options) {
    const onLayoutChange = options && typeof options.onLayoutChange === "function" ? options.onLayoutChange : function () {};
    let active = false, card = null, input = null, scrollEl = null, disposed = false, evalFrame = 0;
    let multiline = false, scrollable = false;
    let compactTextWidth = 0, compactCardWidth = 0;

    function setAttr(el, name, on) {
        if (!el || typeof el.setAttribute !== "function" || typeof el.removeAttribute !== "function") return false;
        const had = typeof el.getAttribute === "function" ? el.getAttribute(name) === "true" : false;
        const next = Boolean(on);
        if (had === next) return false;
        if (next) el.setAttribute(name, "true");
        else el.removeAttribute(name);
        return true;
    }

    function clearCardState(targetCard) {
        const changedA = setAttr(targetCard, "data-mobile-multiline", false);
        const changedB = setAttr(targetCard, "data-mobile-input-scrollable", false);
        multiline = false;
        scrollable = false;
        return changedA || changedB;
    }

    function findInput(targetCard) {
        if (!targetCard || typeof targetCard.querySelector !== "function") return null;
        return targetCard.querySelector(TAVERN_MOBILE_COMPOSER_INPUT_SELECTOR);
    }

    function findScroll(targetCard) {
        if (!targetCard || typeof targetCard.querySelector !== "function") return null;
        return targetCard.querySelector(TAVERN_MOBILE_COMPOSER_SCROLL_SELECTOR);
    }

    const inputMutations = typeof view.MutationObserver === "function" ? new view.MutationObserver(function () {
        scheduleEval();
    }) : null;
    const inputResize = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(function () {
        scheduleEval();
    }) : null;

    function onInputEvent() {
        scheduleEval();
    }

    function detach() {
        inputMutations?.disconnect();
        inputResize?.disconnect();
        if (card && typeof card.removeEventListener === "function") {
            card.removeEventListener("input", onInputEvent, true);
            card.removeEventListener("compositionend", onInputEvent, true);
        }
        input = null;
        scrollEl = null;
    }

    function attach(nextCard) {
        detach();
        card = nextCard && typeof nextCard.querySelector === "function" ? nextCard : null;
        compactTextWidth = 0;
        compactCardWidth = 0;
        multiline = Boolean(card && typeof card.getAttribute === "function" && card.getAttribute("data-mobile-multiline") === "true");
        scrollable = Boolean(card && typeof card.getAttribute === "function" && card.getAttribute("data-mobile-input-scrollable") === "true");
        if (!card) return;
        input = findInput(card);
        scrollEl = findScroll(card);
        if (typeof card.addEventListener === "function") {
            card.addEventListener("input", onInputEvent, true);
            card.addEventListener("compositionend", onInputEvent, true);
        }
        if (input) {
            inputMutations?.observe(input, { childList: true, subtree: true, characterData: true });
            inputResize?.observe(input);
        }
        if (scrollEl && scrollEl !== input) inputResize?.observe(scrollEl);
        if (active) scheduleEval();
    }

    function evaluate() {
        evalFrame = 0;
        if (disposed || !card) return;
        if (!active) {
            if (clearCardState(card)) onLayoutChange();
            return;
        }
        // 宿主重建内部编辑器节点时重新挂载监听。
        if (!input || !input.isConnected) {
            const nextInput = findInput(card);
            const nextScroll = findScroll(card);
            if (nextInput !== input || nextScroll !== scrollEl) {
                inputMutations?.disconnect();
                inputResize?.disconnect();
                input = nextInput;
                scrollEl = nextScroll;
                if (input) {
                    inputMutations?.observe(input, { childList: true, subtree: true, characterData: true });
                    inputResize?.observe(input);
                }
                if (scrollEl && scrollEl !== input) inputResize?.observe(scrollEl);
            }
        }
        if (!input) {
            if (clearCardState(card)) onLayoutChange();
            return;
        }
        const draft = inspectComposerDraft(input);
        if (draft.isEmpty) {
            if (!multiline && typeof input.clientWidth === "number" && input.clientWidth > 0) {
                const st = typeof view.getComputedStyle === "function" ? view.getComputedStyle(input) : null;
                const padX = (parseFloat(st && st.paddingLeft) || 0) + (parseFloat(st && st.paddingRight) || 0);
                compactTextWidth = Math.max(48, input.clientWidth - padX);
                compactCardWidth = typeof card.getBoundingClientRect === "function" ? card.getBoundingClientRect().width : 0;
            }
            if (clearCardState(card)) onLayoutChange();
            return;
        }

        const style = typeof view.getComputedStyle === "function" ? view.getComputedStyle(input) : null;
        const fontSize = parseFloat(style && style.fontSize) || 16;
        const parsedLine = parseFloat(style && style.lineHeight);
        const lineHeight = Number.isFinite(parsedLine) && parsedLine > 0 ? parsedLine : fontSize * 1.5;
        const padTop = parseFloat(style && style.paddingTop) || 0;
        const padBottom = parseFloat(style && style.paddingBottom) || 0;
        const padLeft = parseFloat(style && style.paddingLeft) || 0;
        const padRight = parseFloat(style && style.paddingRight) || 0;
        const padX = padLeft + padRight;
        const singleLineBoxH = lineHeight + padTop + padBottom;
        const wrapHeightLimit = singleLineBoxH + lineHeight * 0.45;
        const textBounds = draft.isTextarea ? null : measureContentEditableTextBounds(doc, input);
        const scrollHeight = Number(input.scrollHeight) || 0;
        const clientHeight = Number(input.clientHeight) || 0;
        const scrollWidth = Number(input.scrollWidth) || 0;
        const clientWidth = Number(input.clientWidth) || 0;
        const wrappedByBounds = Boolean(textBounds && textBounds.height > lineHeight * 1.45);
        const wrappedByScroll = scrollHeight > wrapHeightLimit || (draft.isTextarea && clientHeight > 0 && scrollHeight > clientHeight + 2);
        const overflowedHorizontal = clientWidth > 0 && scrollWidth > clientWidth + 2;

        let nextMultiline = multiline;
        if (!multiline) {
            if (clientWidth > 0) {
                compactTextWidth = Math.max(48, clientWidth - padX);
                compactCardWidth = typeof card.getBoundingClientRect === "function" ? card.getBoundingClientRect().width : 0;
            }
            if (draft.explicitMulti || wrappedByBounds || wrappedByScroll || overflowedHorizontal) {
                nextMultiline = true;
            }
        } else {
            if (draft.explicitMulti || wrappedByBounds || wrappedByScroll) {
                nextMultiline = true;
            } else {
                const currentCardW = typeof card.getBoundingClientRect === "function" ? card.getBoundingClientRect().width : 0;
                let refCompactW = compactTextWidth;
                if (!(refCompactW > 0) || (currentCardW > 0 && compactCardWidth > 0 && Math.abs(currentCardW - compactCardWidth) > 12)) {
                    refCompactW = estimateCompactTextWidth(card, padX);
                }
                const singleLineTextW = textBounds ? textBounds.width : measurePlainTextWidth(doc, draft.text.trim(), style, fontSize);
                const collapseLimit = Math.max(32, refCompactW - TAVERN_MOBILE_COMPOSER_HYSTERESIS_PX);
                if (refCompactW > 0 && singleLineTextW > 0 && singleLineTextW <= collapseLimit) {
                    nextMultiline = false;
                }
            }
        }

        const multilineChanged = setAttr(card, "data-mobile-multiline", nextMultiline);
        multiline = nextMultiline;

        // 仅在已处于展开态且本帧未刚切态时直接测滚动溢出；刚切态时排下一帧，避免写后立即强同步布局。
        if (!multiline) {
            const scrollChanged = setAttr(card, "data-mobile-input-scrollable", false);
            scrollable = false;
            if (multilineChanged || scrollChanged) onLayoutChange();
        } else if (multilineChanged) {
            onLayoutChange();
            scheduleEval();
        } else {
            const scrollTarget = scrollEl || input;
            const nextScrollable = Boolean(
                (scrollTarget && scrollTarget.scrollHeight > scrollTarget.clientHeight + 2) ||
                (draft.isTextarea && input.scrollHeight > input.clientHeight + 2)
            );
            const scrollChanged = setAttr(card, "data-mobile-input-scrollable", nextScrollable);
            scrollable = nextScrollable;
            if (scrollChanged) onLayoutChange();
        }
    }

    function scheduleEval() {
        if (disposed || evalFrame) return;
        evalFrame = view.requestAnimationFrame(evaluate);
    }

    return {
        bind(nextCard) {
            const resolved = nextCard && typeof nextCard.querySelector === "function" ? nextCard : null;
            if (resolved === card) return;
            if (card) clearCardState(card);
            attach(resolved);
        },
        setActive(nextActive) {
            const on = Boolean(nextActive);
            if (active === on) return;
            active = on;
            if (!active) {
                if (card && clearCardState(card)) onLayoutChange();
            } else if (card) {
                scheduleEval();
            }
        },
        dispose() {
            disposed = true;
            if (evalFrame) view.cancelAnimationFrame(evalFrame);
            if (card) clearCardState(card);
            detach();
            card = null;
        }
    };
}

// 键盘和页面必须同一帧动。安卓上 visualViewport 的 resize 要等输入法动画收尾才来，
// 只按它锁像素就会出现「输入法先弹，页面过一会才上移」，事件漏一次还会彻底不动。
// 所以先看布局视口本身有没有变短：变短说明原生窗口或父级 iframe 已经跟着键盘缩了，
// 外壳直接 100% 跟随重排就是同帧的；只有键盘浮在页面之上（Chrome 的 resizes-visual）
// 才退回 visualViewport 像素锁高，否则输入条会被键盘盖住。
function tavernShellHeight(layoutHeight, visualHeight) {
    const layout = Number(layoutHeight) || 0;
    if (!(layout > 0)) return null;
    const visual = Math.min(Number(visualHeight) > 0 ? Number(visualHeight) : layout, layout);
    if (Math.round(layout - visual) < TAVERN_KEYBOARD_INSET_MIN) return "100%";
    return Math.round(visual) + "px";
}

// 输入法压住外壳底部的那一截（CSS px），直接给输入条垫底。
// 只有输入法自己的矩形知道它压到哪：布局视口和可视化视口都能缩到键盘上方，
// 却都量不到键盘还盖着页面多少 —— 那一段的输入框下半截就是这么丢的。
// boundingRect 在不同内核里的坐标系说法不一（有报告给过对不上任何已知原点的值），
// 只认「压在底部那一截」：上沿落在可视区下半段，垫高不超过输入法自身高度。
// 量级不对就是坐标系不认识，宁可垫 0 —— 垫多了会把输入条顶到屏幕中间。
function keyboardPadPx(keyboard, shellHeight) {
    const rect = keyboard && keyboard.boundingRect;
    if (!rect) return 0;
    const shell = Number(shellHeight) || 0;
    const top = Number(rect.top);
    const height = Number(rect.height);
    if (!(shell > 0) || !Number.isFinite(top) || !(height > 0)) return 0;
    if (top < shell * 0.5) return 0;
    return Math.round(Math.max(0, Math.min(shell - top, height)));
}

function installVisualViewportPin(doc) {
    const view = doc && doc.defaultView;
    if (!view || !doc.documentElement) return function () {};
    const html = doc.documentElement;
    const vv = view.visualViewport;
    const keyboard = view.navigator && view.navigator.virtualKeyboard;
    const narrow = view.matchMedia(TAVERN_MOBILE_QUERY);
    const touch = view.matchMedia("(pointer: coarse)");
    const properties = ["--dsh-vv-top", "--dsh-vv-height", "--dsh-shell-height", "--dsh-keyboard-inset", "--dsh-keyboard-lift", "--dsh-composer-offset", "--dsh-sheet-max", "--dsh-header-bottom", "--dsh-composer-left", "--dsh-composer-width", "--dsh-sheet-left", "--dsh-sheet-right"];
    const previous = properties.map(name => [name, html.style.getPropertyValue(name), html.style.getPropertyPriority(name)]);
    let frame = 0, chaseFrame = 0, chaseUntil = 0, disposed = false, seat = null, card = null, header = null, boxDirty = true;
    let lastInnerH = -1, lastInnerW = -1, lastVvH = -1, lastVvTop = -1, lastKbTop = -1, lastKbH = -1, lastNativeIme = -1;
    // Android 原生 APK（API 30+）WindowInsetsAnimation 逐帧键盘同步状态：
    // 动画期间 WebView 与外壳保持 100% 高度不重排，仅通过 GPU translate3d 逐帧贴合键盘顶沿；
    // 动画停稳瞬间在同帧内原子清除 transform 并收敛布局高度，零跳动、零白屏。
    let nativeImeHeight = 0, nativeImeTarget = 0, nativeImeAnimating = false, nativeRestSafeBottom = 0;
    let animActive = false, animCurrentIme = 0, animRestSafeDrop = 0, restLayout = null;
    let animMode = "none", animWasAtBottom = false, animStartLift = 0, animScrollDrop = 0, animOpenMaxScrollShift = 0;
    let animSeat = null, animCard = null, animFixedSheet = null, animScroller = null, animFlow = null;
    // 原生逐帧键盘的覆盖层状态：停稳留白、单段动画、是否跟随底部、当前消息流位移。
    let overlayPad = 0, overlaySeg = null, overlayFollow = false, animFlowTy = 0;
    let easeFrame = 0, easeStartAt = 0, easeFrom = 0, easeTo = 0, easeLeaving = null;
    const reducedMotion = typeof view.matchMedia === "function" ? view.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const nativeBridge = view.DshTavernNative;
    const hasNativeImeSync = Boolean(nativeBridge && typeof nativeBridge.setImeSyncEnabled === "function");
    const overlayKeyboard = hasNativeImeSync;
    // Anything wider than the screen lets a phone browser zoom the page out to fit it: the layout viewport grows past
    // 100vw, so every overlay sized to the screen (stage CONFIG art, the phone, sheets) leaves a strip on the right.
    // A phone layout never wants that zoom-out; pinch zoom in stays.
    const viewportMeta = doc.querySelector('meta[name="viewport"]');
    const viewportContent = viewportMeta ? viewportMeta.getAttribute("content") || "" : "";
    const heldContent = /minimum-scale/.test(viewportContent) ? viewportContent : (viewportContent ? viewportContent + ", " : "") + "minimum-scale=1";
    function holdScale(on) {
        const next = on ? heldContent : viewportContent;
        if (viewportMeta && viewportMeta.getAttribute("content") !== next) viewportMeta.setAttribute("content", next);
    }
    // classList.add/remove rewrite the class attribute even when nothing changes; that no-op mutation
    // re-ran document-wide observers (surface styles, quote colours) on every focus change.
    function removeClasses(...names) { const present = names.filter(name => html.classList.contains(name)); if (present.length) html.classList.remove(...present); }
    function toggleClass(name, on) { const next = Boolean(on); if (html.classList.contains(name) !== next) html.classList.toggle(name, next); }
    const observer = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(function () { boxDirty = true; schedule(); }) : null;
    const composerMultiline = createComposerMultilineController(doc, view, {
        onLayoutChange: function () {
            boxDirty = true;
            schedule();
        }
    });
    function setPx(name, value) {
        const next = Math.max(0, Math.round(value)) + "px";
        // 上游移动插件也观察 style，避免每次流式更新触发无意义的全树协调。
        if (html.style.getPropertyValue(name) !== next) html.style.setProperty(name, next);
    }
    function setValue(name, value) {
        if (html.style.getPropertyValue(name) !== value) html.style.setProperty(name, value);
    }
    function restore() {
        for (const [name, value, priority] of previous) {
            if (value) html.style.setProperty(name, value, priority);
            else html.style.removeProperty(name);
        }
    }
    function rebind() {
        const nextSeat = doc.querySelector("[data-composer-seat]");
        const nextCard = doc.querySelector("[data-composer-card]");
        const nextHeader = doc.querySelector(TAVERN_HEADER_SELECTOR);
        if (seat === nextSeat && card === nextCard && header === nextHeader) return;
        boxDirty = true;
        observer?.disconnect();
        seat = nextSeat; card = nextCard; header = nextHeader;
        for (const element of [seat, card, header]) if (element) observer?.observe(element);
        // A capped seat keeps its own box size while content grows, so watch its children too.
        if (seat && seat.children) for (const child of seat.children) observer?.observe(child);
        composerMultiline.bind(card);
    }
    function formatSafeBottomPx(value) {
        const v = Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : 0;
        return v === 0 ? "0px" : `${v}px`;
    }
    function setNativeSafeBottom(value) {
        if (!hasNativeImeSync) return;
        const next = formatSafeBottomPx(value);
        if (html.style.getPropertyValue("--dsha-safe-area-inset-bottom") !== next) {
            html.style.setProperty("--dsha-safe-area-inset-bottom", next);
        }
    }
    function readComputedPadBottom(el) {
        if (!el || typeof view.getComputedStyle !== "function") return 0;
        try {
            const raw = view.getComputedStyle(el).paddingBottom;
            const n = parseFloat(raw);
            return Number.isFinite(n) && n > 0 ? n : 0;
        } catch (_) {
            return 0;
        }
    }
    function computeRestSafeDrop(frameEl, seatEl, restSafeBottom) {
        if (!(restSafeBottom > 0)) return 0;
        const framePad = readComputedPadBottom(frameEl);
        const seatPad = readComputedPadBottom(seatEl);
        const frameHasSafe = Boolean(frameEl && typeof frameEl.hasAttribute === "function" && frameEl.hasAttribute("data-mobile-nav"));
        const seatHasSafe = html.classList.contains("dsh-tavern-viewport-pinned") || html.classList.contains("dsh-tavern-coarse-play");
        const frameSafe = frameHasSafe ? Math.min(framePad, restSafeBottom) : 0;
        const seatSafe = seatHasSafe ? Math.min(seatPad, restSafeBottom) : 0;
        return Math.round((frameSafe + seatSafe) * 100) / 100;
    }
    function clearAnimTransforms() {
        if (animSeat && animSeat.style) animSeat.style.transform = "";
        if (animCard && animCard.style) animCard.style.transform = "";
        if (animFixedSheet && animFixedSheet.style) animFixedSheet.style.transform = "";
        if (animFlow && animFlow.style) animFlow.style.transform = "";
    }
    let restoreClosingFrame = null;
    function publishFullHeight(fullH) {
        setValue("--dsh-shell-height", "100%");
        if (fullH > 0) {
            setPx("--dsh-vv-height", fullH);
            if (html.style.getPropertyValue("--dsha-mobile-visible-vh")) {
                setPx("--dsha-mobile-visible-vh", fullH);
            }
        }
    }
    function expandClosingFrame(frameEl, drop) {
        // 根变量会触发主题、消息和嵌入卡片的观察器。收起时仅展开外壳，
        // 把外壳和输入栏即将恢复的底部留白合并预留，停稳才发布全局高度。
        const style = frameEl.style;
        const saved = ["height", "padding-bottom"].map(name =>
            [name, style.getPropertyValue(name), style.getPropertyPriority(name)]);
        style.setProperty("height", "100%", "important");
        style.setProperty("padding-bottom", formatSafeBottomPx(drop), "important");
        restoreClosingFrame = function () {
            for (const [name, value, priority] of saved) {
                if (value) style.setProperty(name, value, priority);
                else style.removeProperty(name);
            }
        };
    }
    function resetAnimRefs() {
        if (restoreClosingFrame) {
            restoreClosingFrame();
            restoreClosingFrame = null;
        }
        animSeat = null;
        animCard = null;
        animFixedSheet = null;
        animScroller = null;
        animFlow = null;
        animMode = "none";
        animWasAtBottom = false;
        animStartLift = 0;
        animScrollDrop = 0;
        animOpenMaxScrollShift = 0;
    }
    function cancelFallbackEase() {
        if (easeFrame) {
            view.cancelAnimationFrame(easeFrame);
            easeFrame = 0;
        }
        easeLeaving = null;
    }
    function applyGpuLift(imePx) {
        if (overlayKeyboard) { applyOverlayLift(imePx); return; }
        const clamped = Math.max(0, Number(imePx) || 0);
        animCurrentIme = clamped;
        const lift = Math.max(0, clamped - animRestSafeDrop);
        const ty = lift > 0.25 ? `translate3d(0, ${-Math.round(lift * 100) / 100}px, 0)` : "";
        if (animFixedSheet) {
            if (animCard && animCard.isConnected && animCard.style) animCard.style.transform = ty;
            if (animFixedSheet.isConnected && animFixedSheet.style) animFixedSheet.style.transform = ty;
        } else if (animSeat && animSeat.isConnected && animSeat.style) {
            animSeat.style.transform = ty;
        }
        if (animFlow && animFlow.isConnected && animFlow.style) {
            let flowLift = 0;
            if (animMode === "open" && animWasAtBottom && animOpenMaxScrollShift > 0) {
                flowLift = Math.min(lift, animOpenMaxScrollShift);
            } else if (animMode === "close" && animScrollDrop > 0 && animStartLift > 0) {
                flowLift = animScrollDrop * Math.min(1, Math.max(0, lift / animStartLift));
            }
            animFlow.style.transform = flowLift > 0.25 ? `translate3d(0, ${-Math.round(flowLift * 100) / 100}px, 0)` : "";
        }
    }
    function reverseImeLift(height) {
        // 弹起还没停稳，滚动条尚未接手，收起时从消息当前的位移继续。
        animStartLift = Math.max(0, height - animRestSafeDrop);
        animScrollDrop = Math.min(animStartLift, animOpenMaxScrollShift);
    }
    function beginImeAnimation(startIme, targetIme, restSafeBottom) {
        if (overlayKeyboard) { beginOverlayAnimation(startIme, targetIme, restSafeBottom); return; }
        const frameEl = typeof doc.querySelector === "function"
            ? doc.querySelector('[data-slot="root"] > [class*="_frame"], [data-mobile-nav="frame"]')
            : null;
        const currentSeat = (seat && seat.isConnected) ? seat : (typeof doc.querySelector === "function" ? doc.querySelector("[data-composer-seat]") : null);
        const currentCard = (card && card.isConnected) ? card : (typeof doc.querySelector === "function" ? doc.querySelector("[data-composer-card]") : null);
        const currentScroller = typeof doc.querySelector === "function" ? doc.querySelector("[data-conversation-scroll]") : null;
        const currentFlow = currentScroller && typeof currentScroller.querySelector === "function"
            ? currentScroller.querySelector("[data-chat-flow]")
            : null;
        const openSheet = currentSeat && typeof currentSeat.querySelector === "function"
            ? currentSeat.querySelector(".dsh-tavern-candidate-question:not(.collapsed)")
            : null;
        const wasSettledOpen = !animActive && nativeImeHeight >= TAVERN_KEYBOARD_INSET_MIN;

        animSeat = currentSeat;
        animCard = currentCard;
        animFixedSheet = openSheet;
        animScroller = currentScroller;
        animFlow = currentFlow;
        animMode = targetIme > startIme ? "open" : (targetIme < startIme ? "close" : "resize");

        if (wasSettledOpen) {
            const prevScrollTop = currentScroller ? Number(currentScroller.scrollTop) || 0 : 0;
            const prevScrollHeight = currentScroller ? Number(currentScroller.scrollHeight) || 0 : 0;
            const prevClientHeight = currentScroller ? Number(currentScroller.clientHeight) || 0 : 0;
            animWasAtBottom = Boolean(currentScroller && (prevScrollHeight - prevScrollTop - prevClientHeight <= 24));
            const fullH = Number(view.innerHeight) || 0;
            const settledIme = nativeImeHeight;
            const reuseLayout = restLayout && restLayout.frame === frameEl && restLayout.seat === currentSeat
                && restLayout.bottom === restSafeBottom && restLayout.height === fullH && restLayout.width === view.innerWidth;
            // 原子切回 100% 满屏高度并恢复底部安全区，同时在同一帧用 translate3d 接住原位（视觉位移 0px）。
            animActive = true;
            nativeImeHeight = 0;
            if (reuseLayout && targetIme === 0 && frameEl?.style && currentSeat && currentScroller && !openSheet
                && !doc.querySelector('[data-shortcut-modal="settings"]')) {
                expandClosingFrame(frameEl, restLayout.drop);
            } else {
                setNativeSafeBottom(restSafeBottom);
                publishFullHeight(fullH);
            }
            // 普通收起复用弹起前的安全区，按扩容后的滚动上限计算夹紧量。
            // 写完根样式再读 padding 或 scrollTop 会让 WebView 在动画首帧同步重排。
            if (reuseLayout) {
                animRestSafeDrop = restLayout.drop;
                const growth = Math.max(0, settledIme - animRestSafeDrop);
                const nextMax = Math.max(0, prevScrollHeight - prevClientHeight - growth);
                animScrollDrop = Math.max(0, prevScrollTop - nextMax);
            } else {
                // 键盘已打开时进入页面、旋转屏幕或换了输入栏，需要重新测量。
                animRestSafeDrop = computeRestSafeDrop(frameEl, currentSeat, restSafeBottom);
                animScrollDrop = currentScroller ? Math.max(0, prevScrollTop - currentScroller.scrollTop) : 0;
            }
            animStartLift = Math.max(0, settledIme - animRestSafeDrop);
            animOpenMaxScrollShift = 0;
        } else if (!animActive) {
            animRestSafeDrop = computeRestSafeDrop(frameEl, currentSeat, restSafeBottom);
            restLayout = { frame: frameEl, seat: currentSeat, bottom: restSafeBottom, drop: animRestSafeDrop,
                height: Number(view.innerHeight) || 0, width: view.innerWidth };
            animScrollDrop = 0;
            animStartLift = 0;
            animOpenMaxScrollShift = 0;
            if (currentScroller) {
                const scTop = Number(currentScroller.scrollTop) || 0;
                const scH = Number(currentScroller.scrollHeight) || 0;
                const clH = Number(currentScroller.clientHeight) || 0;
                animWasAtBottom = (scH - scTop - clH <= 24);
                if (animWasAtBottom && animMode === "open") {
                    const targetLift = Math.max(0, targetIme - animRestSafeDrop);
                    const beforeMax = Math.max(0, scH - clH);
                    const afterMax = Math.max(0, scH - Math.max(0, clH - targetLift));
                    let shift = Math.max(0, afterMax - beforeMax);
                    if (currentFlow && currentFlow.lastElementChild && currentSeat
                        && typeof currentFlow.lastElementChild.getBoundingClientRect === "function"
                        && typeof currentSeat.getBoundingClientRect === "function") {
                        const lastBottom = currentFlow.lastElementChild.getBoundingClientRect().bottom;
                        const targetSeatTop = currentSeat.getBoundingClientRect().top - targetLift;
                        shift = Math.min(shift, Math.max(0, lastBottom - targetSeatTop));
                    }
                    animOpenMaxScrollShift = Math.min(targetLift, shift);
                }
            } else {
                animWasAtBottom = false;
            }
            animActive = true;
        } else {
            // 动画中途变向（如未完全弹起即手势收回）：从当前帧位置无缝续接。
            if (animMode === "close") {
                reverseImeLift(startIme);
            }
        }
        applyGpuLift(startIme);
    }
    function finishImeAnimation(finalIme, restSafeBottom) {
        if (overlayKeyboard) { finishOverlayAnimation(finalIme, restSafeBottom); return; }
        const shouldRestoreBottom = animActive && animMode === "open" && animWasAtBottom && animOpenMaxScrollShift > 0
            && animScroller && animScroller.isConnected;
        const prevScrollTop = shouldRestoreBottom ? (Number(animScroller.scrollTop) || 0) : 0;
        const scrollShift = shouldRestoreBottom ? animOpenMaxScrollShift : 0;
        const scrollerToRestore = shouldRestoreBottom ? animScroller : null;

        if (finalIme < TAVERN_KEYBOARD_INSET_MIN) restLayout = null;
        animActive = false;
        nativeImeAnimating = false;
        nativeImeHeight = Math.max(0, Number(finalIme) || 0);
        nativeImeTarget = nativeImeHeight;
        nativeRestSafeBottom = Math.max(0, Number(restSafeBottom) || 0);
        animCurrentIme = nativeImeHeight;

        // 原子收口：同帧清除 GPU 位移、更新安全区与外壳高度、并交接滚动位置。
        clearAnimTransforms();
        setNativeSafeBottom(nativeImeHeight >= TAVERN_KEYBOARD_INSET_MIN ? 0 : nativeRestSafeBottom);
        if (restoreClosingFrame && nativeImeHeight < TAVERN_KEYBOARD_INSET_MIN) {
            publishFullHeight(Number(view.innerHeight));
        }
        resetAnimRefs();
        boxDirty = true;
        sync();
        if (scrollerToRestore) {
            scrollerToRestore.scrollTop = prevScrollTop + scrollShift;
        }
    }
    function evalEaseAt(t) {
        const change = easeTo - easeFrom;
        if (t >= 1) return easeTo;
        if (easeLeaving === null) {
            const inv = 1 - t;
            return Math.max(0, easeFrom + change * (1 - inv * inv * inv));
        }
        return Math.max(0, easeFrom + t * (easeLeaving + t * (3 * change - 2 * easeLeaving + t * (easeLeaving - 2 * change))));
    }
    function syncGlobalImeState(height, target, animating, restSafeBottom, dispatchEvent) {
        const st = {
            height: Math.max(0, Number(height) || 0),
            target: Math.max(0, Number(target) || 0),
            animating: Boolean(animating),
            restSafeBottom: Math.max(0, Number(restSafeBottom) || 0),
        };
        view.__dshNativeImeState = st;
        if (dispatchEvent && typeof view.dispatchEvent === "function" && typeof view.CustomEvent === "function") {
            try {
                view.dispatchEvent(new view.CustomEvent("dsh-tavern:ime", { detail: st }));
            } catch (_) {}
        }
    }
    function startFallbackEase(targetIme, restSafeBottom) {
        const now = Date.now();
        let currentPos = animActive ? animCurrentIme : nativeImeHeight;
        let leaving = null;
        if (easeFrame) {
            const elapsed = Math.max(0, now - easeStartAt);
            const t = Math.min(1, elapsed / TAVERN_IME_EASE_MS);
            const step = Math.min(0.01, Math.max(0.001, 1 - t));
            currentPos = evalEaseAt(t);
            const rawSpeed = (evalEaseAt(Math.min(1, t + step)) - currentPos) / step;
            const limit = 3 * Math.abs(targetIme - currentPos);
            leaving = Math.max(-limit, Math.min(limit, rawSpeed));
            cancelFallbackEase();
        }
        easeFrom = currentPos;
        easeTo = targetIme;
        easeLeaving = leaving;
        easeStartAt = now;
        nativeImeAnimating = true;
        nativeImeTarget = targetIme;
        nativeRestSafeBottom = restSafeBottom;
        syncGlobalImeState(currentPos, targetIme, true, restSafeBottom, false);
        beginImeAnimation(currentPos, targetIme, restSafeBottom);
        function tick() {
            easeFrame = 0;
            if (disposed) return;
            const t = Math.min(1, Math.max(0, (Date.now() - easeStartAt) / TAVERN_IME_EASE_MS));
            if (t >= 1) {
                easeLeaving = null;
                syncGlobalImeState(easeTo, easeTo, false, nativeRestSafeBottom, false);
                finishImeAnimation(easeTo, nativeRestSafeBottom);
                syncGlobalImeState(easeTo, easeTo, false, nativeRestSafeBottom, true);
                return;
            }
            applyGpuLift(evalEaseAt(t));
            easeFrame = view.requestAnimationFrame(tick);
        }
        easeFrame = view.requestAnimationFrame(tick);
    }
    function onNativeImeFrame(height, target, animating, restSafeBottom, fromNativeAnim) {
        if (disposed) return;
        const h = Math.max(0, Number(height) || 0);
        const t = Math.max(0, Number(target) || 0);
        const sb = Math.max(0, Number(restSafeBottom) || 0);
        const isAnim = Boolean(animating);
        const isNativeAnim = Boolean(fromNativeAnim);
        nativeRestSafeBottom = sb;
        if (overlayKeyboard) {
            onOverlayImeFrame(h, t, sb, isAnim, isNativeAnim);
            return;
        }
        if (!narrow.matches && !touch.matches) {
            cancelFallbackEase();
            if (animActive) {
                clearAnimTransforms();
                resetAnimRefs();
                animActive = false;
            }
            nativeImeHeight = h;
            nativeImeTarget = t;
            nativeImeAnimating = isAnim;
            return;
        }
        if (isAnim) {
            cancelFallbackEase();
            nativeImeAnimating = true;
            nativeImeTarget = t;
            if (!animActive) {
                beginImeAnimation(h, t, sb);
            } else {
                const nextMode = t > h ? "open" : (t < h ? "close" : animMode);
                if (nextMode !== animMode && nextMode !== "resize") {
                    // 收起中途重新打开时沿用夹紧量，避免消息先跳回底部再上移。
                    if (restoreClosingFrame && nextMode === "open") {
                        animOpenMaxScrollShift = animScrollDrop;
                        animWasAtBottom = animScrollDrop > 0;
                    }
                    animMode = nextMode;
                    if (nextMode === "close") reverseImeLift(h);
                }
                applyGpuLift(h);
            }
            return;
        }
        // 停稳帧：若此前是逐帧动画，立刻原子收口；若无原生逐帧动画且发生大幅跳变，按 dsh-go 缓动曲线平滑过渡。
        if (isNativeAnim || animActive) {
            cancelFallbackEase();
            finishImeAnimation(h, sb);
            return;
        }
        const delta = Math.abs(h - nativeImeHeight);
        const allowEase = !(reducedMotion && reducedMotion.matches)
            && delta >= TAVERN_KEYBOARD_INSET_MIN
            && Boolean((seat && seat.isConnected) || (typeof doc.querySelector === "function" && doc.querySelector("[data-composer-seat]")));
        if (allowEase) {
            startFallbackEase(h, sb);
            return;
        }
        cancelFallbackEase();
        finishImeAnimation(h, sb);
    }
    // ── 原生逐帧键盘覆盖层 ──────────────────────────────────────────────
    // 原生 APK 开启逐帧 IME 同步时，键盘是覆盖在页面上的独立区域：外壳始终保持
    // 满屏高度，输入栏用 sticky 的 bottom 偏移抬到键盘上方，消息流只在读者位于
    // 底部时跟随。动画帧用 GPU 位移续接，停稳时一次性交接成 bottom 偏移与消息流
    // 垫底，不再改外壳高度或 WebView 尺寸。
    function findFrameElement() {
        return typeof doc.querySelector === "function"
            ? doc.querySelector('[data-slot="root"] > [class*="_frame"], [data-mobile-nav="frame"]')
            : null;
    }
    function findConversationScroller() {
        return typeof doc.querySelector === "function" ? doc.querySelector("[data-conversation-scroll]") : null;
    }
    function setOverlayPad(pixels) {
        const next = Math.max(0, Math.round(Number(pixels) || 0));
        overlayPad = next;
        setPx("--dsh-keyboard-lift", next);
    }
    function applyOverlayLift(imePx) {
        const ime = Math.max(0, Number(imePx) || 0);
        animCurrentIme = ime;
        const lift = Math.max(0, ime - animRestSafeDrop);
        const seatTy = overlayPad - lift;
        const flowTy = overlayFlowTyAt(ime);
        animFlowTy = flowTy;
        const seatValue = Math.abs(seatTy) > 0.25 ? `translate3d(0, ${Math.round(seatTy * 100) / 100}px, 0)` : "";
        if (animFixedSheet) {
            if (animCard && animCard.isConnected && animCard.style) animCard.style.transform = seatValue;
            if (animFixedSheet.isConnected && animFixedSheet.style) animFixedSheet.style.transform = seatValue;
        } else if (animSeat && animSeat.isConnected && animSeat.style) {
            animSeat.style.transform = seatValue;
        }
        if (animFlow && animFlow.isConnected && animFlow.style) {
            animFlow.style.transform = Math.abs(flowTy) > 0.25 ? `translate3d(0, ${Math.round(flowTy * 100) / 100}px, 0)` : "";
        }
    }
    function overlayFlowTyAt(imePx) {
        const seg = overlaySeg;
        if (!seg) return animFlowTy;
        const lift = Math.max(0, (Number(imePx) || 0) - animRestSafeDrop);
        let progress = 1;
        if (seg.targetLift !== seg.startLift) {
            progress = Math.min(1, Math.max(0, (lift - seg.startLift) / (seg.targetLift - seg.startLift)));
        }
        return seg.flowFrom + (seg.flowTo - seg.flowFrom) * progress;
    }
    function beginOverlayAnimation(startIme, targetIme, restSafeBottom) {
        const frameEl = findFrameElement();
        const currentSeat = (seat && seat.isConnected) ? seat : (typeof doc.querySelector === "function" ? doc.querySelector("[data-composer-seat]") : null);
        const currentCard = (card && card.isConnected) ? card : (typeof doc.querySelector === "function" ? doc.querySelector("[data-composer-card]") : null);
        const currentScroller = findConversationScroller();
        const currentFlow = currentScroller && typeof currentScroller.querySelector === "function"
            ? currentScroller.querySelector("[data-chat-flow]")
            : null;
        const openSheet = currentSeat && typeof currentSeat.querySelector === "function"
            ? currentSeat.querySelector(".dsh-tavern-candidate-question:not(.collapsed)")
            : null;
        animSeat = currentSeat;
        animCard = currentCard;
        animFixedSheet = openSheet;
        animScroller = currentScroller;
        animFlow = currentFlow;
        const flowFrom = animActive ? overlayFlowTyAt(Number(startIme) || 0) : 0;
        if (!animActive) {
            // 是否跟随底部要在恢复安全区之前判断：停稳开键盘时安全区为 0，
            // 恢复后的最大滚动位置会变大，不能拿它和原来的 scrollTop 比较。
            let scrollTop = 0, maxScroll = 0;
            if (currentScroller) {
                scrollTop = Math.max(0, Number(currentScroller.scrollTop) || 0);
                maxScroll = Math.max(0, (Number(currentScroller.scrollHeight) || 0) - (Number(currentScroller.clientHeight) || 0));
            }
            overlayFollow = Boolean(currentScroller) && scrollTop >= maxScroll - 24;
            // 从停稳的开键盘状态收起时，先把底部安全区恢复回停稳态，输入栏和消息
            // 在同一次布局里接住 48px 落差；停稳时再按它计算留白。
            if (nativeImeHeight >= TAVERN_KEYBOARD_INSET_MIN && Number(targetIme) < Number(startIme)) {
                setNativeSafeBottom(restSafeBottom);
            }
            animRestSafeDrop = computeRestSafeDrop(frameEl, currentSeat, restSafeBottom);
        }
        const sc = currentScroller;
        const targetPad = Math.max(0, Number(targetIme) - animRestSafeDrop);
        const scrollTop = sc ? Math.max(0, Number(sc.scrollTop) || 0) : 0;
        const contentHeight = sc ? Math.max(0, (Number(sc.scrollHeight) || 0) - overlayPad) : 0;
        const clientHeight = sc ? Number(sc.clientHeight) || 0 : 0;
        const endMax = Math.max(0, contentHeight + targetPad - clientHeight);
        let followEnd = Math.min(scrollTop, endMax);
        if (overlayFollow) {
            if (endMax <= scrollTop) {
                followEnd = endMax;
            } else {
                // 只有把最后一条顶到输入栏上沿才算跟随，短对话不会被推着往上滚。
                let need = endMax - scrollTop;
                const last = currentFlow && currentFlow.lastElementChild;
                if (last && currentSeat) {
                    const lastBottom = last.getBoundingClientRect().bottom;
                    const seatTop = currentSeat.getBoundingClientRect().top;
                    need = Math.min(need, Math.max(0, lastBottom - (seatTop - (targetPad - overlayPad))));
                }
                followEnd = scrollTop + need;
            }
        }
        overlaySeg = {
            startIme: Number(startIme) || 0,
            targetIme: Number(targetIme) || 0,
            startLift: Math.max(0, (Number(startIme) || 0) - animRestSafeDrop),
            targetLift: targetPad,
            flowFrom,
            flowTo: scrollTop - followEnd,
        };
        animWasAtBottom = overlayFollow;
        animMode = targetPad > overlayPad ? "open" : (targetPad < overlayPad ? "close" : "resize");
        animStartLift = Math.max(0, (Number(startIme) || 0) - animRestSafeDrop);
        animTargetLift = targetPad;
        animActive = true;
        applyOverlayLift(startIme);
    }
    function finishOverlayAnimation(finalIme, restSafeBottom) {
        const ime = Math.max(0, Number(finalIme) || 0);
        const frameEl = findFrameElement();
        const currentSeat = (seat && seat.isConnected) ? seat : (typeof doc.querySelector === "function" ? doc.querySelector("[data-composer-seat]") : null);
        const sc = (animScroller && animScroller.isConnected) ? animScroller : findConversationScroller();
        const restSafe = Math.max(0, Number(restSafeBottom) || 0);
        const open = ime >= TAVERN_KEYBOARD_INSET_MIN;
        const wasActive = animActive;
        const flowTy = overlayFlowTyAt(ime);
        const scrollTop = sc ? Math.max(0, Number(sc.scrollTop) || 0) : 0;
        let following = wasActive ? overlayFollow : false;
        if (!wasActive && sc) {
            const max0 = Math.max(0, (Number(sc.scrollHeight) || 0) - (Number(sc.clientHeight) || 0));
            following = scrollTop >= max0 - 24;
        }
        clearAnimTransforms();
        animFlowTy = 0;
        animActive = false;
        overlaySeg = null;
        // 键盘打开时底部安全区由键盘覆盖，收起时恢复系统导航条留白（与原生停稳写入一致）。
        setNativeSafeBottom(open ? 0 : restSafe);
        const drop = computeRestSafeDrop(frameEl, currentSeat, restSafe);
        const nextPad = Math.max(0, ime - drop);
        setOverlayPad(nextPad);
        resetAnimRefs();
        nativeImeHeight = ime;
        nativeImeTarget = ime;
        nativeImeAnimating = false;
        nativeRestSafeBottom = restSafe;
        if (sc) {
            const max1 = Math.max(0, (Number(sc.scrollHeight) || 0) - (Number(sc.clientHeight) || 0));
            let next = Math.min(scrollTop, max1);
            if (wasActive) {
                // 逐帧动画按最后一帧的消息流位移接力到 scrollTop，视觉位置不变。
                next = Math.min(max1, Math.max(0, Math.round(scrollTop - flowTy)));
            } else if (following) {
                // 没有逐帧动画的跳变：按停稳后的布局决定消息该停在哪，短对话不会硬滚到底。
                if (max1 <= scrollTop) {
                    next = max1;
                } else {
                    let need = max1 - scrollTop;
                    const flow = typeof sc.querySelector === "function" ? sc.querySelector("[data-chat-flow]") : null;
                    const last = flow && flow.lastElementChild;
                    if (last && currentSeat) {
                        need = Math.min(need, Math.max(0, last.getBoundingClientRect().bottom - currentSeat.getBoundingClientRect().top));
                    }
                    next = scrollTop + need;
                }
            }
            if (Math.abs(next - (Number(sc.scrollTop) || 0)) > 0.5) sc.scrollTop = next;
        }
        boxDirty = true;
        sync();
    }
    function onOverlayImeFrame(h, t, sb, isAnim, isNativeAnim) {
        if (!narrow.matches && !touch.matches) {
            cancelFallbackEase();
            if (animActive) {
                clearAnimTransforms();
                resetAnimRefs();
                animActive = false;
                overlaySeg = null;
                animFlowTy = 0;
            }
            setOverlayPad(0);
            nativeImeHeight = h;
            nativeImeTarget = t;
            nativeImeAnimating = isAnim;
            return;
        }
        if (isAnim) {
            cancelFallbackEase();
            nativeImeAnimating = true;
            nativeImeTarget = t;
            if (!animActive) {
                beginOverlayAnimation(h, t, sb);
            } else {
                const nextDir = Math.sign(t - h);
                const currentDir = overlaySeg ? Math.sign(overlaySeg.targetIme - overlaySeg.startIme) : 0;
                if (nextDir !== 0 && nextDir !== currentDir) beginOverlayAnimation(h, t, sb);
                else applyOverlayLift(h);
            }
            return;
        }
        if (isNativeAnim || animActive) {
            cancelFallbackEase();
            finishOverlayAnimation(h, sb);
            return;
        }
        const delta = Math.abs(h - nativeImeHeight);
        const allowEase = !(reducedMotion && reducedMotion.matches)
            && delta >= TAVERN_KEYBOARD_INSET_MIN
            && Boolean((seat && seat.isConnected) || (typeof doc.querySelector === "function" && doc.querySelector("[data-composer-seat]")));
        if (allowEase) {
            startFallbackEase(h, sb);
            return;
        }
        cancelFallbackEase();
        finishOverlayAnimation(h, sb);
    }
    function snapshotChanged() {
        const innerH = Number(view.innerHeight) || 0;
        const innerW = Number(view.innerWidth) || 0;
        const vvH = vv ? Number(vv.height) || 0 : innerH;
        const vvTop = vv ? Number(vv.offsetTop) || 0 : 0;
        const rect = keyboard && keyboard.boundingRect;
        const kbTop = rect && Number.isFinite(Number(rect.top)) ? Number(rect.top) : -1;
        const kbH = rect && Number.isFinite(Number(rect.height)) ? Number(rect.height) : 0;
        const nIme = !animActive && nativeImeHeight >= TAVERN_KEYBOARD_INSET_MIN ? nativeImeHeight : 0;
        return boxDirty || innerH !== lastInnerH || innerW !== lastInnerW || vvH !== lastVvH || vvTop !== lastVvTop || kbTop !== lastKbTop || kbH !== lastKbH || nIme !== lastNativeIme;
    }
    function recordSnapshot() {
        const innerH = Number(view.innerHeight) || 0;
        lastInnerH = innerH;
        lastInnerW = Number(view.innerWidth) || 0;
        lastVvH = vv ? Number(vv.height) || 0 : innerH;
        lastVvTop = vv ? Number(vv.offsetTop) || 0 : 0;
        const rect = keyboard && keyboard.boundingRect;
        lastKbTop = rect && Number.isFinite(Number(rect.top)) ? Number(rect.top) : -1;
        lastKbH = rect && Number.isFinite(Number(rect.height)) ? Number(rect.height) : 0;
        lastNativeIme = !animActive && nativeImeHeight >= TAVERN_KEYBOARD_INSET_MIN ? nativeImeHeight : 0;
        boxDirty = false;
    }
    function sync() {
        frame = 0;
        if (disposed || animActive) return;
        toggleClass("dsh-tavern-coarse-play", narrow.matches);
        if (!narrow.matches && !touch.matches) {
            composerMultiline.setActive(false);
            removeClasses("dsh-tavern-viewport-pinned", "dsh-tavern-short-viewport", "dsh-tavern-seat-scroll");
            restore();
            holdScale(false);
            recordSnapshot();
            return;
        }
        holdScale(true);
        // 双指缩放时保留原布局供用户平移查看；不能把缩放误判成软键盘。
        if (vv && Math.abs(vv.scale - 1) > 0.02) return;
        rebind();
        composerMultiline.setActive(narrow.matches);
        const height = vv ? vv.height : view.innerHeight;
        const top = vv ? vv.offsetTop : 0;
        if (!(height > 0)) return;
        // 先一次性批量读完所有几何属性，再统一写 CSS 变量与类名：
        // 若先写 <html> 自定义属性再读 getBoundingClientRect()，会触发整棵 DOM 树的强制同步布局。
        const headerBottom = header ? header.getBoundingClientRect().bottom - top : 44;
        const pin = seat || card;
        const pinRect = pin ? pin.getBoundingClientRect() : null;
        const rectTop = pinRect ? pinRect.top : 0;
        const activeCard = card || pin;
        const bounds = activeCard ? (activeCard === pin ? pinRect : activeCard.getBoundingClientRect()) : null;
        const seatScroll = Boolean(seat && seat.scrollHeight > seat.clientHeight + 1);
        const viewportWidth = Number(doc.documentElement.clientWidth) || Number(view.innerWidth) || 0;
        const layoutH = Number(view.innerHeight) || height;
        const nativeIme = !animActive && nativeImeHeight >= TAVERN_KEYBOARD_INSET_MIN ? nativeImeHeight : 0;
        let shell, keyboardInset, visible;
        if (overlayKeyboard) {
            // 原生逐帧键盘是覆盖层：外壳始终满屏，键盘只决定可视高度与输入栏的
            // sticky 偏移。页面尺寸在键盘开合中保持不变。
            shell = "100%";
            keyboardInset = 0;
            visible = Math.max(0, layoutH - nativeIme);
        } else {
            // 原生 APK 启用逐帧 IME 同步时 WebView 保持满屏不缩尺寸，停稳后由外壳高度扣减 nativeIme；
            // 取 Math.min 保证即使 WebView 自身缩小了 visualViewport 也不会双重扣减。
            const effectiveVisual = nativeIme > 0
                ? Math.min(height, Math.max(1, layoutH - nativeIme))
                : height;
            // 外壳高度：布局视口已被顶上去就 100%，键盘浮在页面上（含原生逐帧模式）才用可视区像素。
            shell = tavernShellHeight(layoutH, effectiveVisual);
            // 外壳真占多高：100% 时由布局视口决定，否则就是脚本算出来的那一段。
            const shellHeight = shell && shell !== "100%" ? parseFloat(shell) : layoutH;
            // 剩下的差额交给输入条自己垫：键盘压住多少就抬多少，外壳不用再动。
            keyboardInset = keyboardPadPx(keyboard, shellHeight);
            visible = Math.max(0, shellHeight - keyboardInset);
        }
        toggleClass("dsh-tavern-viewport-pinned", true);
        setValue("--dsh-shell-height", shell || "100%");
        setPx("--dsh-keyboard-inset", keyboardInset);
        // 外壳高度已经按布局视口算的时候，可视区偏移由页面自己负责，不能再叠一次。
        setPx("--dsh-vv-top", shell === "100%" ? 0 : top);
        setPx("--dsh-vv-height", visible);
        // 整个外壳使用可视区高度，输入条仍贴外壳底部，避免重复叠加键盘补偿。
        setPx("--dsh-header-bottom", headerBottom);
        // 横屏键盘下优先保留编辑和发送；展开列表改为可关闭的覆盖层。
        toggleClass("dsh-tavern-short-viewport", visible - headerBottom < 280);
        if (pin && bounds) {
            // 平板多栏布局中浮层只覆盖当前聊天列，不跨过左右侧栏。
            setPx("--dsh-composer-left", bounds.left);
            setPx("--dsh-composer-width", bounds.width);
            // position:fixed 的 bottom 以布局视口底边为基准；满屏 WebView 时须用 layoutH。
            const fixedBottomRef = (overlayKeyboard || nativeIme > 0) ? layoutH : visible;
            setPx("--dsh-composer-offset", composerOffsetPx(fixedBottomRef, top, rectTop));
            setPx("--dsh-sheet-max", sheetMaxPx(visible, rectTop - top, headerBottom));
            // 窄/中栏贴聊天列（留 8px 边距，不跨左右侧栏且不被大内边距皮肤压窄）；
            // 宽单栏（输入卡因 max-width 居中留白超过 96px）对齐输入卡宽度，避免抽屉横铺整屏。
            const anchor = pinRect && bounds.width > 0 && pinRect.width - bounds.width > 96 ? bounds : (pinRect || bounds);
            const anchorRight = Number.isFinite(anchor.right) ? anchor.right : anchor.left + anchor.width;
            const sheetLeft = Math.max(8, Math.round(anchor.left) + 8);
            const sheetRight = viewportWidth > 0 ? Math.max(8, Math.round(viewportWidth - anchorRight) + 8) : -1;
            if (viewportWidth > 0 && anchor.width > 32 && sheetLeft + sheetRight < viewportWidth - 64) {
                setPx("--dsh-sheet-left", sheetLeft);
                setPx("--dsh-sheet-right", sheetRight);
            } else {
                html.style.removeProperty("--dsh-sheet-left");
                html.style.removeProperty("--dsh-sheet-right");
            }
        } else {
            html.style.removeProperty("--dsh-composer-offset");
            html.style.removeProperty("--dsh-sheet-max");
            html.style.removeProperty("--dsh-composer-left");
            html.style.removeProperty("--dsh-composer-width");
            html.style.removeProperty("--dsh-sheet-left");
            html.style.removeProperty("--dsh-sheet-right");
        }
        // Only scroll the seat when its content really exceeds the cap: a scrolling seat clips
        // every menu that opens upward from the composer (更多, access mode, model picker).
        toggleClass("dsh-tavern-seat-scroll", seatScroll);
        recordSnapshot();
    }

    function schedule() {
        if (!disposed && !frame) frame = view.requestAnimationFrame(sync);
    }
    // 输入法动画期间系统可能只在首尾各给一次事件：焦点进出后自己刷几帧，
    // 事件到了立刻跟上，事件漏了也能在下一帧把页面拉回正确高度。
    // 空转帧若视口/键盘几何与观测盒均未变化则跳过 DOM 测量，避免动画期间逐帧强制布局。
    function chase() {
        chaseFrame = 0;
        if (disposed) return;
        if (snapshotChanged()) sync();
        if (Date.now() < chaseUntil) chaseFrame = view.requestAnimationFrame(chase);
    }
    function chaseFor(ms) {
        if (disposed) return;
        chaseUntil = Math.max(chaseUntil, Date.now() + ms);
        if (!chaseFrame) chaseFrame = view.requestAnimationFrame(chase);
    }
    function immediate() {
        if (animActive) return;
        boxDirty = true;
        sync();
        if (!hasNativeImeSync) chaseFor(TAVERN_KEYBOARD_SETTLE_MS);
    }
    // window.resize 与 visualViewport.resize 常在同一帧连续到达：几何已同步过时不再重复
    // 执行全量 sync()，仅续期跟随窗口，避免单帧双倍测量与样式写入。
    function onViewportChange() {
        if (animActive) return;
        if (snapshotChanged()) sync();
        if (!hasNativeImeSync) chaseFor(TAVERN_KEYBOARD_SETTLE_MS);
    }
    // 只有可编辑输入控件进出焦点才会唤起或收起软键盘；普通按钮（如展开/收起侧栏、切换标签）
    // 触发的 focusin/focusout 不应启动 450ms 的逐帧同步布局轮询。
    function isKeyboardTarget(target) {
        if (!target) return true;
        if (target.nodeType !== 1) return false;
        if (target.isContentEditable) return true;
        const tag = String(target.tagName || "").toUpperCase();
        if (tag === "TEXTAREA" || tag === "SELECT") return true;
        if (tag === "INPUT") {
            const type = String(target.type || "text").toLowerCase();
            return !/^(button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/.test(type);
        }
        const ce = typeof target.getAttribute === "function" ? target.getAttribute("contenteditable") : null;
        return ce === "" || ce === "true" || ce === "plaintext-only";
    }
    // 原生 IME 停稳才缩短设置面板，此时 WebView 已做完默认的焦点滚动。
    // 只移动设置内容区，避免 scrollIntoView 连带移动抽屉和底下的会话。
    const settingsResize = typeof view.ResizeObserver === "function" ? new view.ResizeObserver(function (entries) {
        const field = doc.activeElement;
        for (const { target: options } of entries) {
            if (!options.contains(field)) continue;
            const box = options.getBoundingClientRect();
            const input = field.getBoundingClientRect();
            const gap = Math.min(12, (box.height - input.height) / 2);
            if (gap < 0) continue;
            if (input.bottom > box.bottom - gap) options.scrollTop += input.bottom - box.bottom + gap;
            else if (input.top < box.top + gap) options.scrollTop -= box.top + gap - input.top;
        }
    }) : null;
    function onFocusChange(event) {
        if (settingsResize) {
            settingsResize.disconnect();
            if (event?.type === "focusin" && isKeyboardTarget(event.target)) {
                const options = event.target?.closest?.('[data-shortcut-modal="settings"] > [class*="_options"]');
                if (options) settingsResize.observe(options);
            }
        }
        if (isKeyboardTarget(event && event.target)) immediate();
    }
    function onViewportScroll() {
        if (snapshotChanged()) sync();
        const layout = Number(view.innerHeight) || 0;
        const visual = vv && vv.height > 0 ? Number(vv.height) : layout;
        if (Math.round(layout - visual) >= TAVERN_KEYBOARD_INSET_MIN) chaseFor(TAVERN_KEYBOARD_SETTLE_MS);
    }
    function markDirtyAndSchedule() {
        boxDirty = true;
        schedule();
    }
    // 会话切换会替换 seat；只在结构锚点变化时重新测量，不遍历流式正文。
    // 流式生成每帧都会往气泡里塞文本和行内节点：先按最便宜的条件出局，再只对
    // 「含元素子树的新增节点」做锚点扫描，锚点已经失效时直接交给 rebind() 的实时查询。
    const TAVERN_SHELL_ANCHORS = '[data-composer-seat], [data-composer-card], header';
    function anchorsIntroduced(records) {
        for (let index = 0; index < records.length; index += 1) {
            const record = records[index];
            // 流式正文吐字发生在 [data-chat-flow] 内部，不可能引入输入座或顶栏锚点，整条记录跳过。
            const target = record && record.target;
            if (target && target.nodeType === 1 && typeof target.closest === "function" && target.closest("[data-chat-flow]")) continue;
            const added = record.addedNodes;
            for (let node = 0; node < added.length; node += 1) {
                const item = added[node];
                // 文本/注释节点不可能是锚点，流式正文的绝大多数新增都属于这一类。
                if (!item || item.nodeType !== 1) continue;
                if (item.matches('[data-composer-seat], [data-composer-card], header')) return true;
                // 行内排版节点没有元素子树，querySelector 必然落空。
                if (!item.childElementCount) continue;
                if (item.querySelector(TAVERN_SHELL_ANCHORS)) return true;
            }
        }
        return false;
    }
    const mutations = typeof view.MutationObserver === "function" && doc.body ? new view.MutationObserver(records => {
        if (!narrow.matches && !touch.matches) return;
        // 已经排了一帧测量：rebind() 读的是实时 DOM，不需要再扫这批变更。
        if (frame) return;
        if ((seat && !seat.isConnected) || (card && !card.isConnected) || (header && !header.isConnected) || anchorsIntroduced(records)) markDirtyAndSchedule();
    }) : null;
    mutations?.observe(doc.body, { childList: true, subtree: true });
    view.addEventListener("resize", onViewportChange);
    for (const name of ["orientationchange", "pageshow"]) view.addEventListener(name, immediate);
    for (const name of ["focusin", "focusout"]) doc.addEventListener(name, onFocusChange);
    // 原生全屏切换可能只改变安全区样式，不触发窗口 resize；及时重算顶栏与浮层锚点。
    for (const name of ["fullscreenchange", "webkitfullscreenchange"]) doc.addEventListener(name, markDirtyAndSchedule);
    // 键盘事件只有 resize/scroll 两个来源，必须在处理函数里当场改样式，再延后一帧就是肉眼可见的错位。
    vv?.addEventListener("resize", onViewportChange);
    vv?.addEventListener("scroll", onViewportScroll);
    // 输入法自己的几何事件：键盘动画期间每帧都会来，比等可视化视口可靠。
    if (keyboard && typeof keyboard.addEventListener === "function") keyboard.addEventListener("geometrychange", onViewportChange);
    if (hasNativeImeSync) {
        view.__dshNativeImeFrame = onNativeImeFrame;
        try {
            const rawIme = typeof nativeBridge.getImeState === "function" ? nativeBridge.getImeState() : "";
            if (rawIme) {
                const parsed = JSON.parse(rawIme);
                if (parsed && typeof parsed === "object") {
                    nativeImeHeight = Math.max(0, Number(parsed.height) || 0);
                    nativeImeTarget = Math.max(0, Number(parsed.target) || 0);
                    nativeRestSafeBottom = Math.max(0, Number(parsed.restSafeBottom) || 0);
                }
            }
        } catch (_) {}
        try {
            nativeBridge.setImeSyncEnabled(true);
        } catch (_) {}
    }
    narrow.addEventListener("change", markDirtyAndSchedule);
    touch.addEventListener("change", markDirtyAndSchedule);
    sync();
    // 页面带着已经打开的键盘进入（或热重载）时，直接把停稳态落到覆盖层留白上。
    if (overlayKeyboard && nativeImeHeight >= TAVERN_KEYBOARD_INSET_MIN) {
        finishOverlayAnimation(nativeImeHeight, nativeRestSafeBottom);
    }
    return function () {
        disposed = true;
        cancelFallbackEase();
        clearAnimTransforms();
        resetAnimRefs();
        animActive = false;
        overlaySeg = null;
        animFlowTy = 0;
        if (hasNativeImeSync) {
            if (view.__dshNativeImeFrame === onNativeImeFrame) delete view.__dshNativeImeFrame;
            try { nativeBridge.setImeSyncEnabled(false); } catch (_) {}
        }
        if (frame) view.cancelAnimationFrame(frame);
        if (chaseFrame) view.cancelAnimationFrame(chaseFrame);
        settingsResize?.disconnect();
        composerMultiline.dispose();
        observer?.disconnect();
        mutations?.disconnect();
        view.removeEventListener("resize", onViewportChange);
        for (const name of ["orientationchange", "pageshow"]) view.removeEventListener(name, immediate);
        for (const name of ["focusin", "focusout"]) doc.removeEventListener(name, onFocusChange);
        for (const name of ["fullscreenchange", "webkitfullscreenchange"]) doc.removeEventListener(name, markDirtyAndSchedule);
        vv?.removeEventListener("resize", onViewportChange);
        vv?.removeEventListener("scroll", onViewportScroll);
        if (keyboard && typeof keyboard.removeEventListener === "function") keyboard.removeEventListener("geometrychange", onViewportChange);
        narrow.removeEventListener("change", markDirtyAndSchedule);
        touch.removeEventListener("change", markDirtyAndSchedule);
        html.classList.remove("dsh-tavern-coarse-play", "dsh-tavern-viewport-pinned", "dsh-tavern-short-viewport", "dsh-tavern-seat-scroll");
        restore();
        holdScale(false);
    };
}
