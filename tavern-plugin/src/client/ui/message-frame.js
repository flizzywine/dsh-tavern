        function composerOffsetPx(layoutHeight, visualOffsetTop, rectTop) {
            // DOMRect 和 fixed 的定位都基于布局视口；offsetTop 已包含在 rectTop 中，不能再次相加。
            return Math.max(0, Math.round(Number(layoutHeight) - Number(rectTop)));
        }
        function sheetMaxPx(visualHeight, rectTop, chromePx) {
            const available = Math.round(Number(rectTop) - (Number(chromePx) || 0) - 6);
            const cap = Math.round(Number(visualHeight) * 0.6);
            return Math.max(0, Math.min(cap, available));
        }
        // @include modules/mobile-layout.js
        function nativeFullscreenElement(doc) {
            return doc.fullscreenElement || doc.webkitFullscreenElement || null;
        }
        function requestDocumentFullscreen(doc) {
            const root = doc.documentElement;
            const req = root && (root.requestFullscreen || root.webkitRequestFullscreen);
            if (typeof req !== "function") return Promise.resolve(false);
            function attempt(options) {
                try { return Promise.resolve(options ? req.call(root, options) : req.call(root)); }
                catch (error) { return Promise.reject(error); }
            }
            return attempt({ navigationUI: "hide" }).catch(function () { return attempt(); }).then(function () { return true; }).catch(function () { return false; });
        }
        function exitDocumentFullscreen(doc) {
            const exit = doc.exitFullscreen || doc.webkitExitFullscreen;
            if (typeof exit !== "function" || !nativeFullscreenElement(doc)) return Promise.resolve();
            return Promise.resolve(exit.call(doc)).catch(function () {});
        }
        function installMobileImmersiveBars(root, header, startShown) {
            const doc = root.ownerDocument;
            const wake = doc.createElement("button");
            wake.type = "button";
            wake.className = "dsh-tavern-immersive-wake";
            const label = globalThis.__dshTavernT?.("messageFrame.showBars") ?? "轻点屏幕唤回工具栏，滑动收起";
            wake.setAttribute("aria-label", label);
            let hintTimer;
            // 提示放在滚动容器内，从底部起手也能滑动。淡出后让楼层操作重新接收点击。
            const guide = doc.createElement("div");
            guide.className = "dsh-tavern-immersive-guide";
            if (!startShown) {
                wake.setAttribute("data-hint", "");
                hintTimer = setTimeout(() => wake.removeAttribute("data-hint"), 2600);
                root.querySelector("[data-conversation-scroll]")?.appendChild(guide);
            }
            (guide.isConnected ? guide : root).appendChild(wake);

            function showBars(show) {
                // 保持阅读位置。读到末尾时跟随输入栏，否则抵消顶栏改变带来的正文位移。
                const scroll = root.querySelector("[data-conversation-scroll]");
                const top = scroll?.getBoundingClientRect().top;
                const offset = scroll?.scrollTop;
                const atEnd = show && scroll && scroll.scrollHeight - scroll.clientHeight - offset < 2;
                root.dataset.dshImmersive = show ? "shown" : "hidden";
                wake.hidden = show;
                if (!scroll) return;
                const anchor = offset + scroll.getBoundingClientRect().top - top;
                scroll.scrollTop = atEnd ? scroll.scrollHeight : offset <= 0 ? 0 : anchor;
                // 首尾无法用 scrollTop 抵消的位移，随两栏一起滑动，避免末行突然跳到输入框上方。
                const shift = scroll.scrollTop - anchor;
                if (show && Math.abs(shift) > 1) slideContents(scroll, shift, true);
            }
            // 插槽可嵌套多层 display: contents。只滑动第一层实际盒子，
            // 让顶栏和输入座自身的安全区、键盘和弹层锚点始终量到最终坐标。
            function slideContents(bar, shift, story = false) {
                if (doc.documentElement.dataset.dshMotion === "reduced") return;
                for (const child of bar.children) {
                    if (child.hasAttribute("data-composer-seat")) continue;
                    const display = doc.defaultView.getComputedStyle(child).display;
                    if (display === "contents") slideContents(child, shift, story);
                    else if (display !== "none") {
                        const from = { translate: "0 " + shift + "px" };
                        if (!story) from.opacity = 0;
                        child.animate?.([from, {}], { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
                    }
                }
            }
            function reveal() {
                if (wake.hidden) return;
                if (guide.isConnected) {
                    root.appendChild(wake);
                    guide.remove();
                }
                clearTimeout(hintTimer);
                wake.removeAttribute("data-hint");
                showBars(true);
                slideContents(header, -32);
                const seat = root.querySelector("[data-composer-seat]");
                if (seat) slideContents(seat, 40);
            }
            const CLICK_IGNORE = 'button, a, input, textarea, select, label, summary, [contenteditable], [role="button"], [role="link"], [role="menu"], [role="dialog"], [data-composer-seat], img, video, audio, iframe';
            const SWIPE_IGNORE = 'input, textarea, select, [contenteditable], [role="menu"], [role="dialog"], [data-composer-seat], [data-mobile-nav], iframe';
            const isEditing = () => !!doc.activeElement?.matches("[data-composer-seat] :is([contenteditable], textarea, input)");
            // 滑动收起工具栏，轻点正文任意非交互位置唤回；编辑输入时忽略正文手势以免误收输入栏。
            let editing = false;
            let gesture = null;
            let fling = null;
            let suppressClick = false;
            function hideFromScroll(fromTouch = false) {
                gesture = null;
                fling = null;
                if (!wake.hidden) return;
                if (fromTouch) suppressClick = true;
                showBars(false);
            }
            function onPointerDown() {
                suppressClick = false;
                fling = null;
                editing = isEditing();
            }
            function onTouchStart(event) {
                gesture = null;
                fling = null;
                if (!wake.hidden || editing || isEditing() || event.touches.length !== 1 || doc.getSelection()?.isCollapsed === false) return;
                const target = event.target;
                const scroll = target?.closest?.("[data-conversation-scroll]");
                if (!scroll || target.closest(SWIPE_IGNORE)) return;
                const t = event.touches[0];
                gesture = { x: t.clientX, y: t.clientY, scroll, scrollTop: scroll.scrollTop };
            }
            function onTouchMove(event) {
                if (!gesture || !wake.hidden) return;
                if (event.touches.length !== 1 || doc.getSelection()?.isCollapsed === false) {
                    gesture = null;
                    return;
                }
                const dx = event.touches[0].clientX - gesture.x;
                const dy = event.touches[0].clientY - gesture.y;
                if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
                    gesture = null;
                    return;
                }
                if (Math.abs(dy) >= 6 && Math.abs(dy) > Math.abs(dx)) gesture.vertical = true;
                if (Math.abs(dy) >= 16 && Math.abs(dy) > Math.abs(dx)) hideFromScroll(true);
            }
            function onTouchEnd() {
                if (gesture && gesture.vertical && wake.hidden) {
                    fling = { scroll: gesture.scroll, scrollTop: gesture.scrollTop, until: Date.now() + 260 };
                }
                gesture = null;
                editing = false;
            }
            function onTouchCancel() {
                gesture = null;
                editing = false;
            }
            function onScroll(event) {
                if (!wake.hidden) return;
                if (gesture && gesture.vertical && event.target === gesture.scroll && Math.abs(gesture.scroll.scrollTop - gesture.scrollTop) >= 8) {
                    hideFromScroll(true);
                    return;
                }
                if (fling) {
                    if (Date.now() > fling.until) fling = null;
                    else if (event.target === fling.scroll && Math.abs(fling.scroll.scrollTop - fling.scrollTop) >= 12) hideFromScroll(true);
                }
            }
            function onWheel(event) {
                if (!wake.hidden || isEditing() || doc.getSelection()?.isCollapsed === false) return;
                const target = event.target;
                if (!target?.closest?.("[data-conversation-scroll]") || target.closest(SWIPE_IGNORE)) return;
                if (Math.abs(event.deltaY) >= 8 && Math.abs(event.deltaY) > Math.abs(event.deltaX)) hideFromScroll(false);
            }
            function onClick(event) {
                if (suppressClick) {
                    suppressClick = false;
                    return;
                }
                if (wake.hidden || event.defaultPrevented || doc.getSelection()?.isCollapsed === false) return;
                const target = event.target;
                if (!target?.closest || !target.closest("[data-conversation-scroll]") || target.closest(CLICK_IGNORE)) return;
                reveal();
            }
            wake.addEventListener("click", reveal);
            doc.defaultView.addEventListener("pointerdown", onPointerDown, true);
            root.addEventListener("touchstart", onTouchStart, { passive: true });
            root.addEventListener("touchmove", onTouchMove, { passive: true });
            root.addEventListener("touchend", onTouchEnd, { passive: true });
            root.addEventListener("touchcancel", onTouchCancel, { passive: true });
            root.addEventListener("scroll", onScroll, { capture: true, passive: true });
            root.addEventListener("wheel", onWheel, { passive: true });
            root.addEventListener("click", onClick);
            showBars(startShown);
            return function () {
                clearTimeout(hintTimer);
                doc.defaultView.removeEventListener("pointerdown", onPointerDown, true);
                root.removeEventListener("touchstart", onTouchStart);
                root.removeEventListener("touchmove", onTouchMove);
                root.removeEventListener("touchend", onTouchEnd);
                root.removeEventListener("touchcancel", onTouchCancel);
                root.removeEventListener("scroll", onScroll, true);
                root.removeEventListener("wheel", onWheel);
                root.removeEventListener("click", onClick);
                wake.remove();
                guide.remove();
                delete root.dataset.dshImmersive;
            };
        }
        function installTavernImmersiveMode(button) {
            const header = button?.closest("header");
            if (!header) return { enter() {}, leave() {}, dispose() {} };
            const doc = header.ownerDocument;
            const view = doc.defaultView || (typeof window !== "undefined" ? window : null);
            const htmlClass = doc.documentElement && doc.documentElement.classList;
            const root = header.closest?.("[data-phase]");
            const mobile = view?.matchMedia?.(TAVERN_MOBILE_QUERY);
            let removeBars = null;
            let keepBarsShown = false;
            const tabs = view?.MutationObserver && new view.MutationObserver(syncBars);
            let disposed = false, intent = 0;
            function isOn() {
                return !!nativeFullscreenElement(doc) || !!(htmlClass && htmlClass.contains("dsh-tavern-play-fullscreen"));
            }
            function syncBars() {
                const on = htmlClass?.contains("dsh-tavern-play-fullscreen");
                // 对话固定在首位，只有一个视图时没有标签行。轨迹等视图也在正文滚动容器内，
                // 点击记录不能收起返回入口，切回对话时也保留刚才的顶栏。
                const chat = header.querySelector?.('[data-conversation-tabs] button[role="tab"]');
                const immersive = on && chat?.getAttribute("aria-selected") !== "false";
                if (!immersive) keepBarsShown = on;
                const useBars = immersive && root && (mobile?.matches || view?.DshTavernNative);
                header.classList?.toggle("dsh-tavern-immersive-header", immersive && !useBars);
                if (useBars) removeBars ??= installMobileImmersiveBars(root, header, keepBarsShown);
                else if (removeBars) {
                    removeBars();
                    removeBars = null;
                }
            }
            function setOn(on) {
                if (htmlClass) htmlClass.toggle("dsh-tavern-play-fullscreen", on);
                if (on) tabs?.observe(header, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-selected"] });
                else tabs?.disconnect();
                syncBars();
            }
            function enter() {
                if (disposed) return;
                const generation = ++intent;
                setOn(true);
                if (button && typeof button.focus === "function") button.focus();
                requestDocumentFullscreen(doc).then(function () {
                    // 浏览器可延迟完成全屏请求；退出或卸载后不能被旧请求重新打开。
                    if (disposed || generation !== intent) {
                        if (nativeFullscreenElement(doc) === doc.documentElement) exitDocumentFullscreen(doc);
                        return;
                    }
                    setOn(true);
                });
            }
            function leave() {
                const generation = ++intent;
                setOn(false);
                if (button && typeof button.focus === "function") button.focus();
                exitDocumentFullscreen(doc).then(function () { if (!disposed && generation === intent) setOn(false); });
            }
            // The stage's own full screen (gal-entry.js covers the chat first) is not this mode:
            // its header is covered, and toggling the <html> class would restyle the whole page twice.
            let stageFullscreen = false;
            function onFsChange() {
                const full = nativeFullscreenElement(doc);
                if (full && full !== doc.documentElement) return;
                if (full && !(htmlClass && htmlClass.contains("dsh-tavern-play-fullscreen")) && doc.documentElement?.hasAttribute("data-fork-gal-stage")) { stageFullscreen = true; return; }
                if (!full && stageFullscreen) { stageFullscreen = false; return; }
                stageFullscreen = false;
                setOn(!!full);
            }
            function onChromeEvent(event) {
                const action = event && event.detail;
                if (action === "leave" || (action === "toggle" && isOn())) leave();
                else enter();
            }
            if (typeof doc.addEventListener === "function") {
                doc.addEventListener("fullscreenchange", onFsChange);
                doc.addEventListener("webkitfullscreenchange", onFsChange);
            }
            if (view && typeof view.addEventListener === "function") view.addEventListener("dsh-tavern-play-chrome", onChromeEvent);
            mobile?.addEventListener("change", syncBars);
            return {
                enter: enter,
                leave: leave,
                dispose() {
                    disposed = true;
                    ++intent;
                    mobile?.removeEventListener("change", syncBars);
                    setOn(false);
                    if (nativeFullscreenElement(doc) === doc.documentElement) void exitDocumentFullscreen(doc);
                    if (typeof doc.removeEventListener === "function") {
                        doc.removeEventListener("fullscreenchange", onFsChange);
                        doc.removeEventListener("webkitfullscreenchange", onFsChange);
                    }
                    if (view && typeof view.removeEventListener === "function") view.removeEventListener("dsh-tavern-play-chrome", onChromeEvent);
                }
            };
        }
        function FullscreenIcon(props) {
            const on = props.on;
            const d = on
                ? "M2.5 5.5h3v-3 M13.5 5.5h-3v-3 M2.5 10.5h3v3 M13.5 10.5h-3v3"
                : "M2.5 6V2.5H6 M13.5 6V2.5H10 M2.5 10v3.5H6 M13.5 10v3.5H10";
            return React.createElement("svg", {
                width: 15,
                height: 15,
                viewBox: "0 0 16 16",
                fill: "none",
                stroke: "currentColor",
                strokeWidth: 1.75,
                strokeLinecap: "round",
                strokeLinejoin: "round",
                "aria-hidden": "true",
                className: "dsh-tavern-icon-fullscreen"
            }, React.createElement("path", { d: d }));
        }
        function TavernImmersiveAction() {
            const button = React.useRef(null), controller = React.useRef(null);
            const [on, setOn] = React.useState(false);
            React.useEffect(() => {
                controller.current = installTavernImmersiveMode(button.current);
                function sync() {
                    const doc = button.current && button.current.ownerDocument;
                    setOn(!!(doc && (nativeFullscreenElement(doc) || (doc.documentElement && doc.documentElement.classList.contains("dsh-tavern-play-fullscreen")))));
                }
                sync();
                const view = typeof window !== "undefined" ? window : null;
                if (view) {
                    view.addEventListener("fullscreenchange", sync);
                    view.addEventListener("webkitfullscreenchange", sync);
                    view.addEventListener("dsh-tavern-play-chrome", sync);
                }
                return () => {
                    if (view) {
                        view.removeEventListener("fullscreenchange", sync);
                        view.removeEventListener("webkitfullscreenchange", sync);
                        view.removeEventListener("dsh-tavern-play-chrome", sync);
                    }
                    controller.current.dispose();
                    controller.current = null;
                };
            }, []);
            return React.createElement("button", {
                ref: button,
                type: "button",
                className: "dsh-tavern-btn dsh-tavern-play-fullscreen" + (on ? " active" : ""),
                "aria-label": on ? (globalThis.__dshTavernT?.("common.a170c537") ?? "退出全屏") : (globalThis.__dshTavernT?.("common.93c44f6b") ?? "全屏"),
                "aria-pressed": on,
                title: on ? (globalThis.__dshTavernT?.("messageFrame.bf0d47d6") ?? "退出全屏，显示浏览器顶栏和会话标题") : (globalThis.__dshTavernT?.("messageFrame.e2912ddc") ?? "进入全屏并折叠顶部状态栏"),
                onClick: function () {
                    if (on) controller.current?.leave();
                    else controller.current?.enter();
                    const doc = button.current && button.current.ownerDocument;
                    setOn(!!(doc && (nativeFullscreenElement(doc) || (doc.documentElement && doc.documentElement.classList.contains("dsh-tavern-play-fullscreen")))));
                }
            }, React.createElement(FullscreenIcon, { on: on }));
        }
		// The first click both activates the panel and expands it; the iframe only
		// mounts after React commits that state, so wait briefly for it to appear.
		async function waitForTavernFrame(root, timeout = 3000) {
            const start = Date.now();
            for (;;) {
                const frame = root?.querySelector('iframe:not([aria-hidden="true"])');
                if (frame || !root || Date.now() - start > timeout) return frame || null;
                await new Promise(resolve => requestAnimationFrame(() => resolve()));
            }
        }
		// options: { title, wide } — wide fills the window (a card UI sized for the page),
		// otherwise a centred reading sheet (a status panel).
		async function expandTavernFrame(root, options) {
            try {
                const frame = await waitForTavernFrame(root);
                if (!frame) throw new Error((globalThis.__dshTavernT?.("messageFrame.38405ca5") ?? "面板尚未加载，请稍后重试。"));
                openTavernFrameSheet(frame, options);
            } catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.68c9de54") ?? "展开大屏"), error); }
        }

        // @include ui/frame-sheet.js

		function TavernMessageFrame(props) {
            if (props.sessionId && window.document?.body && typeof window.document.body.moveBefore === "function") {
                return React.createElement(TavernRetainedMessageFrame, props);
            }
			const homeRef = React.useRef(null);
			const panelKey = React.useRef(null);
			if (!panelKey.current) panelKey.current = "manual-" + Math.random().toString(36).slice(2);
			const panels = React.useSyncExternalStore(tavernPanelRegistry.subscribe, tavernPanelRegistry.inspect);
			const movable = Boolean(props.sessionId && !props.persistent && /<(?:script|iframe|object|embed)\b/i.test(String(props.content || "")));
			const pinned = panels.some(function (entry) { return entry.id === panelKey.current && entry.pinned; });
			const slotRef = React.useRef(null);
			const lifecycleRef = React.useRef(null);
			const frameProps = Object.assign({}, props, { panelId: props.panelId || "message-" + props.turn + "-" + props.partIndex,
				placement: props.persistent || pinned ? "sidebar" : "message" });
			if (!lifecycleRef.current) lifecycleRef.current = createTavernMessageFrameLifecycle(frameProps);
			const lifecycle = lifecycleRef.current;
			const [state, setState] = React.useState(lifecycle.snapshot);
			const visibleDocument = state.visibleDocument;
			const pendingDocument = state.pendingDocument;
			const height = state.height;
			const [activated, setActivated] = React.useState(props.eager === true);
			const onReadyRef = React.useRef(props.onReady);
			onReadyRef.current = props.onReady;
			const notifiedReadyRef = React.useRef(false);
			const loadFallbackTimerRef = React.useRef(null);
			const notifyReadyOnce = React.useCallback(function () {
				if (notifiedReadyRef.current) return;
				notifiedReadyRef.current = true;
				if (loadFallbackTimerRef.current !== null) { window.clearTimeout(loadFallbackTimerRef.current); loadFallbackTimerRef.current = null; }
				onReadyRef.current?.();
			}, []);
			React.useEffect(function () {
				if (state.ready === true) notifyReadyOnce();
			}, [state.ready, notifyReadyOnce]);
			React.useEffect(function () {
				return function () {
					if (loadFallbackTimerRef.current !== null) { window.clearTimeout(loadFallbackTimerRef.current); loadFallbackTimerRef.current = null; }
				};
			}, []);
			React.useEffect(function () { return lifecycle.start(setState); }, [lifecycle]);
			React.useEffect(function () { lifecycle.update(frameProps); });
			React.useEffect(function () {
				if (props.eager === true) { setActivated(true); return; }
				if (activated) return;
				let observer = null, cancelActivation = null;
				function enqueue() {
					if (cancelActivation) return;
					cancelActivation = enqueueTavernFrameActivation(function () {
						cancelActivation = null;
						setActivated(true);
						if (observer) observer.disconnect();
					});
				}
				const timer = window.setTimeout(function () {
					if (!slotRef.current) return;
					if (typeof window.IntersectionObserver !== "function") { enqueue(); return; }
					observer = new window.IntersectionObserver(function (entries) {
						if (entries[entries.length - 1]?.isIntersecting) enqueue();
						else if (cancelActivation) { cancelActivation(); cancelActivation = null; }
					}, { rootMargin: "240px 0px" });
					observer.observe(slotRef.current);
				}, 120);
				return function () { window.clearTimeout(timer); if (observer) observer.disconnect(); if (cancelActivation) cancelActivation(); };
			}, [activated, props.eager, props.sessionId]);
			function renderFrame(document, hidden) {
				if (!document) return null;
				const pendingHeight = document.height || height;
				return React.createElement("iframe", {
					key: document.token,
					ref: document.ref,
					className: "dsh-tavern-message-frame xiaobaix-iframe",
					title: hidden ? (globalThis.__dshTavernT?.("common.6e23d67e") ?? "正在准备人物卡消息界面") : (globalThis.__dshTavernT?.("common.018eb9be") ?? "人物卡消息界面"),
					"aria-hidden": hidden || undefined,
					sandbox: document.trustedCardMode !== false ? undefined : "allow-scripts",
					referrerPolicy: document.trustedCardMode !== false ? "strict-origin-when-cross-origin" : "no-referrer",
					loading: "lazy",
					srcDoc: document.html,
					onLoad: hidden ? undefined : function () {
						if (notifiedReadyRef.current || loadFallbackTimerRef.current !== null) return;
						loadFallbackTimerRef.current = window.setTimeout(function () {
							loadFallbackTimerRef.current = null;
							notifyReadyOnce();
						}, 1500);
					},
					style: hidden
						? { position: "absolute", left: 0, top: 0, width: "100%", height: pendingHeight + "px", opacity: 0, pointerEvents: "none" }
						: { height: height + "px", overflow: height >= TAVERN_FRAME_MAX_HEIGHT ? "auto" : "hidden" }
				});
			}
			React.useLayoutEffect(function () {
				if (!movable || !slotRef.current || !homeRef.current) return;
				return tavernPanelRegistry.register({ id: panelKey.current, sessionId: props.sessionId,
					title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.5e6af31b", { p0: props.turn, p1: Number(props.partIndex) + 1 }) : ("第 " + props.turn + " 轮 · 面板 " + (Number(props.partIndex) + 1))),
					node: slotRef.current, home: homeRef.current, pinned: false });
			}, [movable, props.sessionId, props.content]);
			React.useLayoutEffect(function () {
				// Story frames follow the reading font size; status panels keep their layout.
				if (props.persistent || !slotRef.current) return;
				return bindTavernFontZoom(slotRef.current, window);
			}, [props.persistent]);
			const frames = activated ? [renderFrame(visibleDocument, false), renderFrame(pendingDocument, true)] : null;
			return React.createElement("div", null,
				movable && !pinned ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: function () {
					try { setActivated(true); tavernPanelRegistry.pin(panelKey.current, true); }
					catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.00a29c8c") ?? "固定面板"), error); }
				} }, (globalThis.__dshTavernT?.("common.b8c79420") ?? "固定到右侧")) : null,
                visibleDocument.sizing ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: () => { setActivated(true); return expandTavernFrame(slotRef.current, { wide: true }); } }, (globalThis.__dshTavernT?.("common.68c9de54") ?? "展开大屏")) : null,
				React.createElement("div", { ref: homeRef },
					React.createElement("div", { ref: slotRef, className: "dsh-tavern-message-frame-slot", style: { position: "relative", height: height + "px" } }, frames)));

		}

		function tavernProjectionForTurn(view, turn) {
			if (!view || !isPlayMode(view.mode) || !Array.isArray(view.replyProjections)) return null;
			const lookup = createSessionViewReader.projectionLookup;
			if (lookup?.has(view.replyProjections)) {
				const projection = lookup.row(view.replyProjections,turn);
				return projection && (Number(projection.version)===1 || Number(projection.version)===2) ? projection : null;
			}
			for (let index = view.replyProjections.length - 1; index >= 0; index -= 1) {
				const projection = view.replyProjections[index];
				if (Number(projection && projection.turn) === Number(turn)) return Number(projection.version) === 1 || Number(projection.version) === 2 ? projection : null;
			}
			return null;
		}

		function tavernLatestProjectionTurn(view) {
			const rows = view?.replyProjections;
			if (!Array.isArray(rows)) return 0;
			const lookup = createSessionViewReader.projectionLookup;
			return lookup?.has(rows) ? lookup.max(rows) : rows.reduce((latest,item)=>Math.max(latest,Number(item && item.turn)||0),0);
		}

		// Presentation only: stable story turns stay untouched; the ordinal comes from
		// the assistant floors' order whenever a label or a distance needs "第几轮".
		function tavernRoundOrdinal(view, turn, missing) {
			const wanted = Number(turn) || 0;
			const fallback = missing === undefined ? wanted : missing;
			const order = view?.displayRoundOrder;
			if (wanted > 0 && Array.isArray(order)) {
				// Stable turns normally increase, so thousands of floors do not turn every
				// row render into a full-history scan. Imported non-monotone orders fall back
				// to the array itself: floor order, not numeric order, remains authoritative.
				let low = 0, high = order.length - 1;
				while (low <= high) {
					const middle = (low + high) >> 1, value = Number(order[middle]);
					if (value === wanted) return middle + 1;
					if (value < wanted) low = middle + 1;
					else high = middle - 1;
				}
				for (let index = 0; index < order.length; index += 1) if (Number(order[index]) === wanted) return index + 1;
			}
			return fallback;
		}

		function tavernStoryTurnForDshTurn(view, turn) {
			const mappings = view && view.regeneratedDshTurns && typeof view.regeneratedDshTurns === "object" ? view.regeneratedDshTurns : {};
			const lookup = createSessionViewReader.storyTurnLookup;
			if (lookup?.has(mappings)) return lookup.read(mappings,turn);
			for (const storyTurn of Object.keys(mappings)) {
				if (Number(mappings[storyTurn]) === Number(turn)) return Number(storyTurn);
			}
			return Number(turn);
		}

		// The inverse: a story turn's DSH turn (a regenerated round answers under a new DSH turn; regeneratedDshTurns maps story to DSH).
		function tavernDshTurnForStoryTurn(view, turn) {
			const mappings = view && view.regeneratedDshTurns && typeof view.regeneratedDshTurns === "object" ? view.regeneratedDshTurns : {};
			const dshTurn = Number(mappings[String(turn)]);
			return dshTurn > 0 ? dshTurn : Number(turn);
		}

		function tavernMvuReceiptForTurn(view, turn) {
			const receipts = view && Array.isArray(view.mvuReceipts) ? view.mvuReceipts : [];
			const ordered = createSessionViewReader.receiptOrderedIndex;
			if (ordered?.info(receipts)) return Number.isNaN(Number(turn)) ? null : ordered.get(receipts,Number(turn))?.receipt || null;
			const lookup = createSessionViewReader.receiptLookup;
			if (lookup?.has(receipts)) return lookup.read(receipts, turn);
			for (let index = receipts.length - 1; index >= 0; index -= 1) {
				if (Number(receipts[index] && receipts[index].turn) === Number(turn)) return receipts[index].receipt || null;
			}
			return null;
		}

		function TavernMvuReceipt(props) {
			const h = React.createElement;
			const [retrying, setRetrying] = React.useState(false);
			const receipt = props.receipt || {};
			const changes = Array.isArray(receipt.changes) ? receipt.changes : [];
			// MVU display/delta mirrors and schema maintenance stay in receipts for diagnostics,
			// but are not extra gameplay changes worth showing to players.
			const sideEffects = (Array.isArray(receipt.sideEffects) ? receipt.sideEffects : []).filter(function (change) {
				return !/^\/(?:delta_data|display_data|schema)(?:\/|$)/.test(String(change && change.path || ""));
			});
			const failures = Array.isArray(receipt.failures) ? receipt.failures : [];
			const missingRequiredTools = Array.isArray(receipt.missingRequiredTools) ? receipt.missingRequiredTools.filter(Boolean) : [];
			const status = ["pending", "updated", "partial", "error", "stale", "interrupted", "unchanged"].includes(receipt.status) ? receipt.status : "unchanged";
			const sideEffectSuffix = sideEffects.length > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrame.417c2a41", { p0: sideEffects.length }) : (" · 人物卡联动 " + sideEffects.length + " 项")) : "";
			const labels = {
				pending: props.busy ? (globalThis.__dshTavernT?.("messageFrame.ca002aa3") ?? "变量结算中…") : (globalThis.__dshTavernT?.("messageFrame.2243e553") ?? "变量结算等待中"),
				interrupted: (globalThis.__dshTavernT?.("common.a8ffd900") ?? "变量结算已中断"),
				updated: (changes.length > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrame.173350d9", { p0: changes.length }) : ("变量已更新 · " + changes.length + " 项")) : (globalThis.__dshTavernT?.("messageFrame.e1c93c0f") ?? "变量已更新 · 旧记录无明细")) + sideEffectSuffix,
				partial: (globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrame.fe3e6c28", { p0: changes.length, p1: failures.length, p2: sideEffectSuffix }) : ("变量部分更新 · " + changes.length + " 项成功 · " + failures.length + " 项失败" + sideEffectSuffix)),
				error: (globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrame.22e64d7a", { p0: failures.length, p1: sideEffectSuffix }) : ("变量更新失败 · " + failures.length + " 项" + sideEffectSuffix)),
				stale: (globalThis.__dshTavernT?.("messageFrame.d97d8a73") ?? "变量结算已过期，未覆盖当前状态"),
				unchanged: (sideEffects.length > 0 ? (globalThis.__dshTavernT?.("messageFrame.36d651ce") ?? "Agent 未更新变量") : (globalThis.__dshTavernT?.("messageFrame.db8c10b1") ?? "本轮变量未更新")) + sideEffectSuffix
			};
			const operationLabels = { set: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), replace: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), add: (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增"), delta: (globalThis.__dshTavernT?.("common.1ac6299a") ?? "增减"), insert: (globalThis.__dshTavernT?.("common.2cd9e6ce") ?? "新增"), delete: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), remove: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), move: (globalThis.__dshTavernT?.("common.591f3aa5") ?? "移动") };
			const summary = h("div", { className: "dsh-tavern-mvu-receipt-summary" }, h("span", { className: "dsh-tavern-mvu-receipt-dot" }), h("span", null, labels[status]));
			async function retry() {
				if (retrying) return;
				setRetrying(true);
				try {
					if (status === "pending") {
						await rpc("retrySettlement", { turn: props.turn }, props.sessionId);
						liveTavernView.invalidate(props.sessionId);
						return;
					}
					await askTavernText({
						title: (globalThis.__dshTavernT?.("common.99ce49ca") ?? "重新结算变量"), description: (globalThis.__dshTavernT?.("common.9f08d4e9") ?? "指导意见（选填），仅对本次结算生效。正文保持不变。"),
						placeholder: (globalThis.__dshTavernT?.("common.12a49b24") ?? "例如：这轮还没有交付物品，不要扣除库存。"),
						allowEmpty: true, maxLength: 4000, confirmLabel: (globalThis.__dshTavernT?.("common.dc633887") ?? "重新结算"),
						onSubmit: guidance => rpc("retrySettlement", { turn: props.turn, guidance }, props.sessionId)
					});
					liveTavernView.invalidate(props.sessionId);
				} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("common.3534f0c5") ?? "重试变量结算"), error); }
				finally { setRetrying(false); }
			}
			const retryButton = props.latest
				? h("button", { type: "button", className: "dsh-tavern-mvu-retry", disabled: retrying || props.busy, onClick: retry }, props.busy ? (globalThis.__dshTavernT?.("common.87b143ef") ?? "结算中…") : retrying ? (globalThis.__dshTavernT?.("common.1a8933af") ?? "重试中…") : status === "pending" ? (globalThis.__dshTavernT?.("common.fd7386ab") ?? "重新投递结算") : ["error", "stale", "interrupted", "partial"].includes(status) ? (globalThis.__dshTavernT?.("common.3534f0c5") ?? "重试变量结算") : (globalThis.__dshTavernT?.("common.99ce49ca") ?? "重新结算变量"))
				: null;
			const hasDetails = String(receipt.summary || "") !== "" || changes.length > 0 || sideEffects.length > 0 || failures.length > 0 || missingRequiredTools.length > 0 || retryButton;
			if (!hasDetails && !props.dialog) return h("div", { className: "dsh-tavern-mvu-receipt", "data-status": status }, summary);
			// dialog mode renders the same content unfolded inside the receipt dialog.
			return h(props.dialog ? "div" : "details", { className: "dsh-tavern-mvu-receipt" + (props.dialog ? " fork-receipt-content" : ""), "data-status": status },
				h(props.dialog ? "div" : "summary", { className: "dsh-tavern-mvu-receipt-summary" }, h("span", { className: "dsh-tavern-mvu-receipt-dot" }), h("span", null, labels[status])),
				h("div", { className: "dsh-tavern-mvu-receipt-body" },
					receipt.summary ? h("div", { className: "dsh-tavern-mvu-receipt-reason" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrame.5a6c5d1d", { p0: String(receipt.summary) }) : ("原因：" + String(receipt.summary)))) : null,
					missingRequiredTools.length ? h("div", { className: "dsh-tavern-mvu-failure" }, "本轮有 " + missingRequiredTools.length + " 个必交插件结算工具未提交：" + missingRequiredTools.join("、")) : null,
					changes.map(function (change, index) { return h("div", { key: "change:" + index, className: "dsh-tavern-mvu-change" },
						h("div", { className: "dsh-tavern-mvu-change-path" }, (operationLabels[change.operation] || (globalThis.__dshTavernT?.("common.d9db02d0") ?? "更新")) + " " + String(change.path || "/")),
						h("div", { className: "dsh-tavern-mvu-change-values" }, change && change.hidden && change.hidden.text ? String(change.hidden.text) : (String(change.before) + " → " + String(change.after)))
					); }),
					sideEffects.length > 0 ? h("div", { className: "dsh-tavern-mvu-side-effect-title" }, (globalThis.__dshTavernT?.("messageFrame.a6176bce") ?? "人物卡脚本联动")) : null,
					sideEffects.map(function (change, index) { return h("div", { key: "side-effect:" + index, className: "dsh-tavern-mvu-change", "data-origin": "card-script" },
						h("div", { className: "dsh-tavern-mvu-change-path" }, (operationLabels[change.operation] || (globalThis.__dshTavernT?.("common.d9db02d0") ?? "更新")) + " " + String(change.path || "/")),
						h("div", { className: "dsh-tavern-mvu-change-values" }, change && change.hidden && change.hidden.text ? String(change.hidden.text) : (String(change.before) + " → " + String(change.after)))
					); }),
					failures.map(function (failure, index) {
						const operation = operationLabels[failure.operation] || String(failure.operation || (globalThis.__dshTavernT?.("common.f3ea6d34") ?? "操作"));
						const path = String(failure.path || failure.command || "/");
						return h("div", { key: "failure:" + index, className: "dsh-tavern-mvu-failure" }, (globalThis.__dshTavernT?.("common.8703d7ba") ?? "失败：") + operation + " " + path + "：" + String(failure.message || (globalThis.__dshTavernT?.("common.5f76edc5") ?? "未知错误")));
					}),
					(status === "error" || status === "partial") && Array.isArray(receipt.runtimeDiagnostics) ? receipt.runtimeDiagnostics.filter(function (item) { return item && item.message && ["warn", "error"].includes(item.level); }).slice(-3).map(function (item, index) { return h("div", { key: "runtime:" + index, className: "dsh-tavern-mvu-failure" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrame.86be0f06", { p0: String(item.message) }) : ("运行时：" + String(item.message)))); }) : null,
					retryButton
				)
			);
		}

		function htmlPartHasPresentation(value) {
			const source = String(value || "").trim();
			if (!source) return false;
			if (/<(?:script|style|link|iframe|object|embed|img|picture|video|audio|canvas|svg|br|hr|input|button|select|textarea|progress|meter)\b/i.test(source)) return true;
			const withoutComments = source.replace(/<!--[\s\S]*?-->/g, "");
			if (withoutComments.replace(/<[^>]*>/g, "").trim() !== "") return true;
			const openingTags = withoutComments.match(/<[a-z][\w:-]*(?:\s[^<>]*?)?\/?\s*>/gi) || [];
			return openingTags.some(function (tag) {
				return /^<[a-z][\w:-]*\s+[^>]*>/i.test(tag) && !/^<[a-z][\w:-]*\s*\/?>$/i.test(tag);
			});
		}

		function projectionPartsOf(projection) {
			if (!projection) return [];
			if (Array.isArray(projection.parts)) return projection.parts.filter(function (part) {
				if (!part || (part.kind !== "markdown" && part.kind !== "html")) return false;
				if (part.kind === "html") return htmlPartHasPresentation(part.content !== undefined ? part.content : part.html || "");
				return String(part.text || "").trim() !== "";
			});
			if (projection.mode === "html" || projection.mode === "rich") {
				const content = String(projection.html || projection.text || "");
				return htmlPartHasPresentation(content) ? [{ kind: "html", content: content }] : [];
			}
			return [{ kind: "markdown", text: String(projection.text || "") }];
		}

        // @include inline-fragment.js
        // @include html-sketch.js

		// The host's MarkdownText memoizes its streaming renderer on the identity of
		// `labels`: a new object each render throws that cache away and re-parses the
		// whole reply from its first character on every frame. Handing out one object
		// per distinct variant keeps the incremental parser alive while streaming.
		const tavernCodeLabelVariants = new Map();
		function tavernCodeLabels(translate) {
			const copyLabel = String(translate("copy"));
			const copiedLabel = String(translate("copied"));
			const key = copyLabel + "\u0000" + copiedLabel;
			let labels = tavernCodeLabelVariants.get(key);
			if (labels === undefined) {
				labels = { copyLabel: copyLabel, copiedLabel: copiedLabel };
				tavernCodeLabelVariants.set(key, labels);
			}
			return labels;
		}
		const tavernMarkdownLabelVariants = new Map();
		function tavernMarkdownLabels(codeLabels) {
			let labels = tavernMarkdownLabelVariants.get(codeLabels);
			if (labels === undefined) {
				labels = { code: codeLabels, footnotes: (globalThis.__dshTavernT?.("common.49a132a7") ?? "脚注") };
				tavernMarkdownLabelVariants.set(codeLabels, labels);
			}
			return labels;
		}

		// Plugin display fragments retain the original source part and paragraph ownership.
		function pluginTextPosition(source, offset) {
			if (!offset) return 0;
			const next = String(source).slice(offset).search(/\S/);
			return Math.max(0, galParagraphCount(String(source).slice(0, offset + Math.max(0, next) + 1)) - 1);
		}

		function renderTavernProjection(projection, options) {
			const h = React.createElement;
			const parts = projectionPartsOf(projection);
			if (options.openingPreview && options.openingPreview.runtime) {
				const content = '<div id="chat"><div class="mes" mesid="0" is_user="false"><div class="mes_text">' + (options.openingPreview.messageHtml !== undefined ? options.openingPreview.messageHtml : parts.map(function (part) {
					if (part.kind === "html") return String(part.content !== undefined ? part.content : part.html || "");
					return '<div class="dsh-tavern-plain-text">' + String(part.text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + '</div>';
				}).join("\n")) + '</div></div></div>';
				return h(TavernMessageFrame, Object.assign({}, options, { key: "opening-runtime", content: content, partIndex: 0, eager: options.eagerFrame }));
			}
			options.plugin?.prepare?.(parts);
			let markdownOrdinal = 0, htmlOrdinal = 0;
			return parts.map(function (part, index) {
				if (part.kind === "markdown") {
					const partKey = "markdown:" + String(markdownOrdinal++);
					const baseMarkdown = options.renderMarkdown || function (text, key, offset = 0) { return h(bubblePublicationType(), { key: key, sessionId: options.sessionId, voiceScope: String(options.turn) + ":" + index + (offset ? ":plugin:" + key : ""), stageSource: options.forkStageSource, stageParaBase: parts.slice(0, index).reduce((n, part) => n + (part.kind === "markdown" ? galParagraphCount(part.text) : 0), 0), stageParaOffset: pluginTextPosition(part.text, offset), interrupted: options.interrupted, voiceAuto: options.voiceAuto, text: text, streaming: options.streaming, labels: tavernMarkdownLabels(options.codeLabels), codeLabels: options.codeLabels, fileMentions: options.mentions }); };
					const scripted = Boolean(options.scriptLayer && !options.streaming);
					const wrapCard = scripted && typeof TavernScriptLayerMedia === "function"
						? (node, id) => h(TavernScriptLayerMedia, { key: id, id: "paper:" + id }, node)
						: undefined;
					const renderMarkdown = options.paper ? (text, key, offset) => paperWeb.project({
                        text, key, offset, render: baseMarkdown, reading: options.paper, slot: options.paperSlot,
                        streaming: options.streaming, scope: [options.sessionId, options.paper.catalog.card, ...options.paperFloor, index],
                        wrapCard
                    }) : baseMarkdown;
					const markdown = options.plugin ? options.plugin.render(String(part.text || ""), index, renderMarkdown, scripted) : renderMarkdown(String(part.text || ""), options.scriptLayer ? index : partKey);
					if (options.scriptLayer) {
						// 流式期间先保留同结构外壳、不挂载脚本层，结束时就地激活，避免整棵正文树卸载重挂载闪烁。
						return h(TavernScriptLayerPart, { key: partKey, layer: options.scriptLayer, active: scripted, partIndex: index, text: String(part.text || "") }, markdown);
					}
					return options.plugin ? h(React.Fragment, { key: partKey }, markdown) : markdown;
				}
				const htmlKey = "html:" + String(htmlOrdinal++);
				// Rounds past the render depth keep their prose; the card's HTML waits for one click.
				if (typeof options.deferHtml === "function") {
					if (parts.findIndex(function (item) { return item.kind === "html"; }) !== index) return null;
					return h("button", { key: htmlKey, type: "button", className: "dsh-tavern-btn dsh-tavern-render-round", title: (globalThis.__dshTavernT?.("messageFrame.e96c7d7b") ?? "只有最近 3 轮渲染卡片界面，更早的轮次只显示文字；点击后渲染本轮"), onClick: options.deferHtml }, (globalThis.__dshTavernT?.("messageFrame.d754aaf2") ?? "渲染此轮"));
				}
				// Plugin markers inside card HTML cannot be split out; show them after that part.
				const pluginHtml = options.plugin && !options.openingPreview ? options.plugin.renderHtmlMarkers(String(part.content !== undefined ? part.content : part.html || "")) : null;
				const content = pluginHtml ? pluginHtml.html : String(part.content !== undefined ? part.content : part.html || "");
				const onReady = typeof options.onFrameReady === "function" ? function () { options.onFrameReady(htmlKey, index); } : undefined;
				// Keep the original frame identity when markers are moved after its HTML.
				const html = options.trustedCardMode !== false && !options.openingPreview && parseTavernInlineFragment(content, window.document)
					? h(TavernInlineFragment, { key: htmlKey, content: content })
					: h(TavernMessageFrame, { key: htmlKey, content: content, sessionId: options.sessionId, turn: options.turn, partIndex: index, frameOwner: options.frameOwner, frameSizing: options.frameSizing, helperContext: options.helperContext, helperContextReader: options.helperContextReader, openingPreview: options.openingPreview, onSelectOpening: options.onSelectOpening, onSubmitOpening: options.onSubmitOpening, trustedCardMode: options.trustedCardMode, eager: options.eagerFrame, executeSlash: options.executeSlash, onReady: onReady });
				return pluginHtml && pluginHtml.after ? h(React.Fragment, { key: htmlKey }, html, pluginHtml.after) : html;
			});
		}

		function TavernScriptLayerMedia(props) {
			const [host] = React.useState(function () { return document.createElement("div"); });
			const attach = React.useCallback(function (slot) {
				if (!slot) { host.remove(); return; }
				slot.tavernMediaHost = host;
				slot.append(host);
			}, [host]);
			return React.createElement("div", { ref: attach, "data-dsh-script-media": props.id }, ReactDOM.createPortal(props.children, host));
		}

		function TavernScriptLayerPart(props) {
			const native = React.useRef(null), layer = React.useRef(null);
			const active = props.active !== false && Boolean(props.layer);
			React.useLayoutEffect(function () {
				if (!active || !native.current || !layer.current) return undefined;
				const unmount = mountTavernScriptLayer({ native: native.current, layer: layer.current, sessionId: props.layer.sessionId, messageId: props.layer.messageId });
				// Once a card script takes the layer over, the native prose (and its quote colors) is hidden;
				// the layer is a copy of plain DOM and needs its own (#305). A hidden layer yields no ranges.
				const colors = installTavernTextColors(layer.current, {}, findTavernQuoteRanges);
				return function () { colors.dispose(); unmount(); };
			}, [active, props.layer && props.layer.sessionId, props.layer && props.layer.messageId, props.partIndex, props.text]);
			// Visibility is toggled by the layer itself; React never sets `hidden` here.
			return React.createElement("div", { className: "dsh-tavern-script-part" },
				React.createElement("div", { ref: native }, props.children),
				active ? React.createElement("div", { ref: layer, className: "mes_text dsh-tavern-script-layer", "data-dsh-script-layer": "", "data-session": props.layer.sessionId, "data-mesid": String(props.layer.messageId) }) : null);
		}

		function TavernAssistantReasoningBox(props) {
			const h = React.createElement;
			const live = Boolean(props && props.live);
			const rawText = String(props && props.text || "");
			const text = typeof formatTavernReasoningText === "function"
				? formatTavernReasoningText(rawText, { view: props && props.reasoningView, depth: props && props.depth })
				: rawText;
			const canHook = typeof React.useRef === "function";
			const detailsRef = canHook ? React.useRef(null) : null;
			const preRef = canHook ? React.useRef(null) : null;
			const scrollStateRef = canHook ? React.useRef({
				pinned: true,
				prevActive: live,
				lastTop: 0,
				programmaticTop: null,
				rafId: 0
			}) : null;
			const useEffectHook = canHook ? (typeof React.useLayoutEffect === "function" ? React.useLayoutEffect : React.useEffect) : null;
			const syncToBottom = canHook ? React.useCallback(function () {
				const pre = preRef.current;
				const details = detailsRef.current;
				if (!pre || !live || !scrollStateRef.current.pinned) return;
				if (details && details.open === false) return;
				const floor = Math.max(0, pre.scrollHeight - pre.clientHeight);
				if (floor <= 0) {
					scrollStateRef.current.lastTop = pre.scrollTop;
					return;
				}
				if (floor - pre.scrollTop > 1) {
					pre.scrollTop = pre.scrollHeight;
					scrollStateRef.current.programmaticTop = pre.scrollTop;
					scrollStateRef.current.lastTop = pre.scrollTop;
				}
			}, [live]) : null;
			if (canHook) {
				useEffectHook(function () {
					const state = scrollStateRef.current;
					if (live && !state.prevActive) state.pinned = true;
					state.prevActive = live;
					if (!text) return;
					if (typeof requestAnimationFrame !== "function") {
						syncToBottom();
						return;
					}
					if (state.rafId) return;
					state.rafId = requestAnimationFrame(function () {
						state.rafId = 0;
						syncToBottom();
					});
				}, [live, text, syncToBottom]);
				React.useEffect(function () {
					return function () {
						const state = scrollStateRef.current;
						if (state && state.rafId && typeof cancelAnimationFrame === "function") {
							cancelAnimationFrame(state.rafId);
							state.rafId = 0;
						}
					};
				}, []);
			}
			const onScroll = canHook ? React.useCallback(function (event) {
				const el = event && event.currentTarget;
				if (!el) return;
				const state = scrollStateRef.current;
				const top = el.scrollTop;
				const floor = Math.max(0, el.scrollHeight - el.clientHeight);
				if (floor - top <= 16) {
					state.pinned = true;
				} else if (state.programmaticTop !== null && Math.abs(top - state.programmaticTop) <= 1) {
					// Ignore async scroll event emitted by syncToBottom when newer chunks grew scrollHeight.
				} else if (top < state.lastTop - 1 || state.programmaticTop === null) {
					state.pinned = false;
				}
				state.programmaticTop = null;
				state.lastTop = top;
			}, []) : undefined;
			const onToggle = canHook ? React.useCallback(function (event) {
				if (event && event.currentTarget && event.currentTarget.open && live && scrollStateRef.current.pinned) {
					syncToBottom();
				}
			}, [live, syncToBottom]) : undefined;
			if (!text) return null;
			return h("details", {
				ref: detailsRef || undefined,
				className: "dsh-tavern-assistant-reasoning",
				open: live,
				onToggle: onToggle
			}, h("summary", null, live ? (globalThis.__dshTavernT?.("common.29653ff3") ?? "思考中…") : (globalThis.__dshTavernT?.("common.bcc347f5") ?? "思考过程")), h("pre", { ref: preRef || undefined, onScroll: onScroll }, text));
		}

		// Third-party plugins: use the public tavernUi API (docs/plugin-api.md), never patch this file; its structure changes freely.
		function renderTavernAssistantBlocks(input) {
			const h = React.createElement;
			// The answer step is drawn twice by DSH: its thinking in the process panel ("reasoning"),
			// the reply below it ("response"). Each seat shows only its own blocks, as DSH's own view does.
			// 思考由 assistant-renderer 按整轮汇总到正文上方（设置 › 高级 › 流式显示思维链），
			// 这里不再把 reasoning 塞进回复座位：玩法回合的思考落在工具步上，逐步行会画很多遍。
			const blocks = (Array.isArray(input.blocks) ? input.blocks : []).filter(function (block) {
				return !block || input.groupPart !== "response" || block.kind !== "reasoning";
			});
			const translate = typeof input.t === "function" ? input.t : function (key, values) {
				if (key === "copy") return (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制");
				if (key === "copied") return (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制");
				if (key === "message.stopped") return (globalThis.__dshTavernT?.("messageFrame.75dddf52") ?? "已停止");
				if (key === "message.unknownBlock") return (globalThis.__dshTavernT?.("messageFrame.54ff0a07") ?? "未知消息块");
				if (key === "json.truncated") return (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b82aeb4e", { p0: String(values && values.total || 0) }) : ("内容过长（共 " + String(values && values.total || 0) + " 项）"));
				return key;
			};
			const codeLabels = input.codeLabels || tavernCodeLabels(translate);
			if (input.plugin?.prepare && !input.projection && !input.htmlSketches) input.plugin.prepare(blocks.map(block => block?.kind === "text" ? { kind: "markdown", text: String(block.text || "") } : null));
			const rendered = [];
			let projected = false;
			for (let index = 0; index < blocks.length; index += 1) {
				const block = blocks[index];
				if (!block) continue;
				if (block.kind === "text") {
					if (input.projection && projected) continue;
					const projection = input.projection;
					if (projection) rendered.push(h(React.Fragment, { key: index }, renderTavernProjection(projection, { forkStageSource: input.forkStageSource, interrupted: input.interrupted, voiceAuto: input.voiceAuto, streaming: input.streaming, codeLabels: codeLabels, mentions: input.mentions, sessionId: input.sessionId, turn: input.turn, frameSizing: input.frameSizing, helperContext: input.helperContext, helperContextReader: input.helperContextReader, trustedCardMode: input.trustedCardMode, eagerFrame: input.eagerFrame, frameOwner: input.frameOwner, executeSlash: input.executeSlash, scriptLayer: input.scriptLayer , plugin: input.plugin, deferHtml: input.deferHtml })));
					else if (input.htmlSketches) rendered.push(h(React.Fragment, { key: index }, splitTavernHtmlSketches(block.text).map(function (part, partIndex) {
						return part.kind === "sketch" ? h(TavernHtmlSketch, { key: partIndex, html: part.html }) : h(TavernColoredMarkdown, { key: partIndex, text: part.text, streaming: input.streaming, labels: tavernMarkdownLabels(codeLabels), codeLabels: codeLabels, fileMentions: input.mentions });
					})));
					else {
						const partKey = "markdown:" + String(index);
						const renderMarkdown = function (text, key, offset = 0) { return h(bubblePublicationType(), { key: key, sessionId: input.sessionId, voiceScope: String(input.turn) + ":" + index + (offset ? ":plugin:" + key : ""), stageSource: input.forkStageSource, stageParaBase: (input.blocks || []).slice(0, index).reduce((n, block) => n + (block.kind === "text" ? galParagraphCount(block.text) : 0), 0), stageParaOffset: pluginTextPosition(block.text, offset), interrupted: input.interrupted, voiceAuto: input.voiceAuto, text: text, streaming: input.streaming, labels: tavernMarkdownLabels(codeLabels), codeLabels: codeLabels, fileMentions: input.mentions }); };
						const markdown = input.plugin ? input.plugin.render(String(block.text || ""), index, renderMarkdown) : renderMarkdown(String(block.text || ""), input.scriptLayer ? index : partKey);
						const wrapped = input.scriptLayer
							? h(TavernScriptLayerPart, { key: partKey, layer: input.scriptLayer, active: false, partIndex: index, text: String(block.text || "") }, markdown)
							: (input.plugin ? h(React.Fragment, { key: partKey }, markdown) : markdown);
						rendered.push(h(React.Fragment, { key: index }, [wrapped]));
					}
					projected = true;
					continue;
				}
				if (block.kind === "reasoning") {
					rendered.push(h(TavernAssistantReasoningBox, { key: index, live: Boolean(input.streaming && index === blocks.length - 1), text: String(block.text || ""), reasoningView: input.reasoningView, depth: input.depth }));
					continue;
				}
				if (block.kind === "image") {
					const start = index;
					const group = [block];
					while (index + 1 < blocks.length && blocks[index + 1] && blocks[index + 1].kind === "image") { group.push(blocks[index + 1]); index += 1; }
					const images = group.map(function (item) { return { attachment: item.attachment }; });
					const imageNodes = typeof input.renderMessageImages === "function"
						? input.renderMessageImages({ images: images, align: "start" })
						: renderTavernMessageImages(input, images, "start");
					if (imageNodes) rendered.push(h(React.Fragment, { key: start }, imageNodes));
					continue;
				}
				if (block.kind !== "tool-call") rendered.push(h(DshUi.JsonBlock, { key: index, label: translate("message.unknownBlock"), payload: block.block || block, truncatedLabel: function (total) { return translate("json.truncated", { total: total }); } }));
			}
			if (input.projection && !projected) {
				rendered.push(h(React.Fragment, { key: "projection" }, renderTavernProjection(input.projection, { forkStageSource: input.forkStageSource, interrupted: input.interrupted, voiceAuto: input.voiceAuto, streaming: false, codeLabels: codeLabels, mentions: input.mentions, sessionId: input.sessionId, turn: input.turn, frameSizing: input.frameSizing, helperContext: input.helperContext, helperContextReader: input.helperContextReader, trustedCardMode: input.trustedCardMode, eagerFrame: input.eagerFrame, frameOwner: input.frameOwner, executeSlash: input.executeSlash , plugin: input.plugin, deferHtml: input.deferHtml })));
			}
			if (input.interrupted) rendered.push(h("span", { key: "stopped", className: "dsh-tavern-assistant-stopped" }, translate("message.stopped")));
			return rendered;
		}

		// Message pictures go through the host Content Factory; older builds also
		// exposed a dedicated renderMessageImages seat. Never crash on either.
		function renderTavernMessageImages(props, images, align) {
			if (!Array.isArray(images) || images.length === 0) return null;
			const input = props || {};
			if (typeof input.renderMessageImages === "function") return input.renderMessageImages({ images: images, align: align });
			if (typeof input.renderFactorySlot === "function") return input.renderFactorySlot("conversation.images.content", { images: images, loadImage: input.loadImage, align: align });
			return null;
		}

		function tavernFormatAttachmentSize(bytes) {
			if (typeof DshUi !== "undefined" && DshUi && typeof DshUi.fileSizeText === "function") {
				try { return DshUi.fileSizeText(bytes); } catch (_) {}
			}
			const n = Number(bytes);
			if (!Number.isFinite(n) || n < 0) return "";
			if (n < 1024) return String(n) + " B";
			if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
			return (n / (1024 * 1024)).toFixed(2) + " MB";
		}

		function tavernAttachmentExtension(name) {
			if (typeof DshUi !== "undefined" && DshUi && typeof DshUi.fileExtension === "function") {
				try { return String(DshUi.fileExtension(name) || "").toUpperCase().slice(0, 8); } catch (_) {}
			}
			const str = String(name || "");
			const dot = str.lastIndexOf(".");
			if (dot <= 0 || dot === str.length - 1) return "";
			return str.slice(dot + 1).toUpperCase().slice(0, 8);
		}

		function userContentParts(content) {
			const texts = [];
			const images = [];
			const files = [];
			const rest = [];
			for (const block of Array.isArray(content) ? content : []) {
				if (block && block.type === "text" && typeof block.text === "string") texts.push(block.text);
				else if (block && block.type === "image" && (block.attachment !== undefined || block.preview !== undefined)) {
					images.push(block.attachment !== undefined ? { attachment: block.attachment } : { preview: block.preview });
				}
				else if (block && block.type === "file" && (block.attachment !== undefined || block.file !== undefined)) {
					files.push(block.attachment !== undefined ? block.attachment : block.file);
				}
				else if (block) rest.push(block);
			}
			return { text: texts.join(""), images: images, files: files, rest: rest };
		}

		function openTavernAttachmentPreview(sessionId, file) {
			if (!file || typeof window === "undefined" || typeof window.dispatchEvent !== "function" || typeof CustomEvent !== "function") return;
			window.dispatchEvent(new CustomEvent("dsh-tavern-open-attachment-preview", {
				detail: {
					sessionId: String(sessionId || ""),
					attachmentId: typeof file.attachmentId === "string" ? file.attachmentId : "",
					name: String(file.name || "未命名文件"),
					bytes: file.bytes !== undefined && file.bytes !== null ? Number(file.bytes) : null
				}
			}));
		}

		function renderTavernUserAttachments(props, attachments, align) {
			const parts = Array.isArray(attachments) ? userContentParts(attachments) : (attachments || { images: [], files: [] });
			const images = Array.isArray(parts.images) ? parts.images : [];
			const files = Array.isArray(parts.files) ? parts.files : [];
			if (images.length === 0 && files.length === 0) return null;
			const h = React.createElement;
			const sessionId = props && props.sessionId ? String(props.sessionId) : "";
			const fileNodes = files.length > 0 ? files.map(function (file, index) {
				const name = String(file && file.name || "未命名文件");
				const ext = tavernAttachmentExtension(name);
				const size = file && file.bytes !== undefined && file.bytes !== null ? tavernFormatAttachmentSize(file.bytes) : "";
				const meta = [ext, size].filter(Boolean).join(" ");
				const icon = typeof DshUi !== "undefined" && DshUi && typeof DshUi.FileTypeIcon === "function"
					? h(DshUi.FileTypeIcon, { path: name, className: "dsh-tavern-user-file-icon" })
					: h("span", { className: "dsh-tavern-user-file-icon dsh-tavern-user-file-icon-fallback", "aria-hidden": "true" }, ext || "FILE");
				const canOpen = Boolean(sessionId && (file && (file.attachmentId || file.name)));
				return h("button", {
					key: "file:" + index,
					type: "button",
					className: "dsh-tavern-user-file-card",
					title: canOpen ? ("点击预览 " + name) : name,
					disabled: !canOpen,
					onClick: canOpen ? function () { openTavernAttachmentPreview(sessionId, file); } : undefined
				},
					icon,
					h("span", { className: "dsh-tavern-user-file-body" },
						h("span", { className: "dsh-tavern-user-file-name" }, name),
						meta ? h("span", { className: "dsh-tavern-user-file-meta" }, meta) : null));
			}) : null;
			let children;
			if (Array.isArray(attachments)) {
				let imageIndex = 0, fileIndex = 0;
				children = attachments.map(function (block, index) {
					if (block?.type === "image" && (block.attachment !== undefined || block.preview !== undefined)) {
						return h(React.Fragment, { key: "image:" + index },
							renderTavernMessageImages(props, [images[imageIndex++]], align || "end"));
					}
					if (block?.type === "file" && (block.attachment !== undefined || block.file !== undefined)) return fileNodes[fileIndex++];
					return null;
				});
			} else {
				children = [images.length > 0 ? renderTavernMessageImages(props, images, align || "end") : null, fileNodes];
			}
			return h("div", { className: "dsh-tavern-user-attachments", "data-message-attachments": "true" }, children);
		}

		function tavernUserTextForTurn(view, turn, content) {
			const fallback = userContentParts(content).text;
			const sources = view && view.inputSources;
			const key = String(Number(turn) || 0);
			if (!sources || !Object.prototype.hasOwnProperty.call(sources, key)) return fallback;
			return String(sources[key] === undefined || sources[key] === null ? "" : sources[key]);
		}
