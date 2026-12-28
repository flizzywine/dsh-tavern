		// The latest reply of the game open in this page, for plugins (docs/plugin-api-ui.md,
		// apiVersion 6). The card workbench has no transcript in Tavern's session view: its
		// replies only exist in DSH's own Chat snapshot, so this observer reads that and
		// publishes a small, stable state. It covers play chats too (same snapshot), which
		// keeps watchReply a single code path.
		function createTavernReplyObserverFeatureModule() {
			const EMPTY_REPLY_NODES = Object.freeze([]);

			function tavernReplyText(blocks) {
				return (Array.isArray(blocks) ? blocks : [])
					.filter(function (block) { return block && block.kind === "text"; })
					.map(function (block) { return String(block.text || ""); })
					.join("\n");
			}
			/**
			 * Pure projection of one DSH Chat snapshot; also used by tests.
			 * @param input { sessionId, partial, nodes, runningCalls, running, view }
			 * @returns the fields tavernUi.watchReply publishes (ReplyState).
			 */
			function tavernReplyState(input) {
				const sessionId = String(input && input.sessionId || "");
				const nodes = Array.isArray(input && input.nodes) ? input.nodes : [];
				const partial = input && input.partial && typeof input.partial === "object" ? input.partial : null;
				const runningCalls = Array.isArray(input && input.runningCalls) ? input.runningCalls : [];
				let latest = null;
				for (let index = nodes.length - 1; index >= 0; index -= 1) {
					const node = nodes[index];
					if (node && node.kind === "assistant") { latest = node; break; }
				}
				// A running step is the streamed text; otherwise the newest finalized reply.
				const streaming = partial !== null;
				const turn = streaming ? Math.max(0, Number(partial.turn) || 0) : Math.max(0, Number(latest && latest.turn) || 0);
				const text = streaming ? tavernReplyText(partial.blocks) : tavernReplyText(latest && latest.blocks);
				let tool = null;
				const runningTool = runningCalls.length ? runningCalls[runningCalls.length - 1] : null;
				if (runningTool && typeof runningTool.name === "string" && runningTool.name !== "") tool = runningTool.name;
				if (tool === null && streaming) {
					const blocks = Array.isArray(partial.blocks) ? partial.blocks : [];
					for (let index = blocks.length - 1; index >= 0; index -= 1) {
						const block = blocks[index];
						if (block && block.kind === "tool-call" && typeof block.name === "string" && block.name !== "") { tool = block.name; break; }
					}
				}
				const view = input && input.view && typeof input.view === "object" ? input.view : null;
				return {
					sessionId: sessionId,
					mode: view && typeof view.mode === "string" ? view.mode : "",
					turn: turn,
					text: text,
					streaming: streaming,
					busy: Boolean(input && input.running === true),
					tool: tool,
					cardSave: view && view.cardSave ? view.cardSave : null
				};
			}

			// Always mounted with the composer, for the session open in this page.
			function TavernReplyObserver(props) {
				const sessionId = String(props.sessionId || "");
				const partial = props.useChat(function (snapshot) { return snapshot && snapshot.legacy ? snapshot.legacy.partial : null; });
				const nodes = props.useChat(function (snapshot) { return snapshot && snapshot.legacy ? snapshot.legacy.nodes : EMPTY_REPLY_NODES; });
				const runningCalls = props.useChat(function (snapshot) { return snapshot && snapshot.legacy ? snapshot.legacy.runningCalls : EMPTY_REPLY_NODES; });
				const running = props.useSession(function (snapshot) { return snapshot.running === true; });
				const live = useLiveTavernView(sessionId, "reply-observer", [["mode"], ["cardSave"]]);
				const view = live && live.view ? live.view : null;
				const cardSave = view && view.cardSave ? view.cardSave : null;
				const mode = view && typeof view.mode === "string" ? view.mode : "";
				const state = React.useMemo(function () {
					return tavernReplyState({ sessionId: sessionId, partial: partial, nodes: nodes, runningCalls: runningCalls, running: running, view: view });
				}, [sessionId, partial, nodes, runningCalls, running, mode,
					cardSave && cardSave.turn, cardSave && cardSave.path, cardSave && cardSave.createsCard, cardSave && cardSave.changed]);
				React.useEffect(function () {
					if (sessionId !== "") return tavernUiExtensions.observeReplies(sessionId);
				}, [sessionId]);
				React.useEffect(function () {
					if (sessionId !== "") tavernUiExtensions.publishReply(state);
				}, [state, sessionId]);
				return null;
			}

			// The first registered plugin slot that asks for this mode, in its own boundary.
			function TavernGameModeSurface(props) {
				const extensionsVersion = useTavernUiExtensions();
				const h = React.createElement, sessionId = props.sessionId;
				const [launchRoot, setLaunchRoot] = React.useState(null);
				const launchRef = React.useCallback(function (node) { if (node) setLaunchRoot(node.shadowRoot || node.attachShadow({ mode: 'open' })); }, []);
				const [modeView, setModeView] = React.useState(null), [modes, setModes] = React.useState([]), [start, setStart] = React.useState(''), [listBusy, setListBusy] = React.useState(false);
				const snapshot = modeView?.snapshot ?? null;
				const [error, setError] = React.useState(''), [pending, setPending] = React.useState(false);
				const pageRef = React.useRef(null);
				const [paused, setPaused] = React.useState(false);
                const [pageOpen, setPageOpen] = React.useState(true);
				const actionLocks = TavernGameModeSurface.actionLocks || (TavernGameModeSurface.actionLocks = new Set());
				// appliedAction counts the action answers shown; answered is the last one's game ({key, revision}), shown the game on screen.
				const appliedAction = React.useRef(0), answered = React.useRef(null), shown = React.useRef(null);
				shown.current = snapshot;
				const readGeneration = React.useRef(0);
				// The session whose reads this surface is showing; null once it unmounts. An action's answer for another session is not shown.
				const liveSession = React.useRef(null);
				const [requestedGeneration, setRequestedGeneration] = React.useState(0);
				React.useEffect(function () {
					let disposed = false, reading = false, dirty = false;
					if (liveSession.current !== sessionId) answered.current = null;
					liveSession.current = sessionId;
					async function refresh() {
						if (disposed) return;
						dirty = true;
						if (reading) return;
						reading = true;
						do {
							dirty = false;
							const generation = readGeneration.current;
							const action = appliedAction.current;
							const isCurrent = () => !disposed && generation === readGeneration.current && action === appliedAction.current;
							try {
								const result = await rpc('gameMode', { op: 'view' }, sessionId);
								// A read sent before an action's answer was shown counts only when it is not older than that answer.
								const sinceAnswer = action !== appliedAction.current && result.mode && answered.current
									&& result.mode.key === answered.current.key && result.mode.revision >= answered.current.revision;
								if (!isCurrent() && !(sinceAnswer && !disposed && generation === readGeneration.current)) continue;
								setModeView({ snapshot: result.mode, generation, extensionsVersion });
								if (!result.mode) { const list = await rpc('gameMode', { op: 'list' }, sessionId); if (isCurrent()) { setModes(list.modes); setStart(list.start); setListBusy(list.busy === true); } }
								else setListBusy(false);
							} catch (e) {
								if (isCurrent()) setError(e.message);
							}
						} while (!disposed && dirty);
						reading = false;
					}
					function invalidate() {
						if (disposed) return;
						// Node changes can retire panels and action receipts. Progress
						// just queues the next read while the in-flight view stays useful.
						readGeneration.current++;
						if (props.pageHost) setRequestedGeneration(readGeneration.current);
						void refresh();
					}
					const stop = tavernSessionSignals.subscribe(sessionId, 'plugin-state:@tavern:game-mode', invalidate, undefined, invalidate);
					const stopProgress = tavernSessionSignals.subscribe(sessionId, 'plugin-state:@tavern:game-mode-progress', refresh);
					invalidate();
					return function () { disposed = true; liveSession.current = null; stop(); stopProgress(); };
				}, [sessionId, extensionsVersion, props.pageHost]);
				// strict: a refusal rejects with its reason instead of answering false (the card's own pages, DshCardPage.advance).
				async function act(input, strict) {
					if (input.op === 'stop' || input.op === 'seek') setPaused(true);
					if (actionLocks.has(sessionId) && input.op !== 'stop') { if (strict) throw new Error("玩法正在推进，稍后再试"); return false; }
					if (input.op !== 'stop') actionLocks.add(sessionId);
					setPending(true); setError('');
					const actingSession = sessionId;
					try {
						const result = await rpc('gameMode', Object.assign({ revision: snapshot && snapshot.revision, actionId: randomId() }, input), sessionId);
						// The answer is the game after the action. The server tells the session the game changed before it answers, so
						// a view read is usually still out here: show the answer now (not a newer revision of this game already shown).
						const after = result.mode;
						const newer = (game) => game && after && game.key === after.key && game.revision > after.revision;
						const answer = strict && after ? { key: after.key, revision: after.revision, busy: after.busy === true, data: after.data } : true;
							// The surface moved to another session (or closed) while the action was out: its answer is not this game.
							if (liveSession.current !== actingSession) return answer;
							if (!after || newer(shown.current)) return true;
						appliedAction.current++;
						answered.current = { key: after.key, revision: after.revision };
						setModeView(function (current) { return newer(current && current.snapshot) ? current : { snapshot: after, generation: readGeneration.current, extensionsVersion }; });
						// strict (the lease's game): answer with the game after the action, for the card's pages to read before it resolves
						return answer;
					}
					catch (e) { setError(e.message); setPaused(true); if (strict) throw e; return false; }
					finally { if (input.op !== 'stop') actionLocks.delete(sessionId); setPending(false); }
				}
				// Stop / step back / undo step back, as a component the page and stage HUD can place.
				const PageControlsState = React.useMemo(() => React.createContext(null), []);
				const controlsRef = React.useRef(null);
				controlsRef.current = { snapshot: snapshot, pending: pending, act: act };
				const GameControls = React.useMemo(function () {
					return function TavernGameControls() {
						// Keep mounted page controls current even inside a memoized plugin toolbar.
						const current = React.useContext(PageControlsState) ?? controlsRef.current;
						const { snapshot, pending, act } = current;
						if (!snapshot) return null;
						return h(React.Fragment, null,
							h('button', { type: 'button', disabled: !pending && !snapshot.busy && !snapshot.preparing, onClick: function () { act({ op: 'stop' }); } }, (globalThis.__dshTavernT?.("common.a17f70a8") ?? "停止")),
							h('button', { type: 'button', disabled: pending || snapshot.busy || snapshot.cursor < 1, onClick: function () { act({ op: 'seek', cursor: snapshot.cursor - 1 }); } }, (globalThis.__dshTavernT?.("replyObserver.14754e0a") ?? "回退一步")),
							h('button', { type: 'button', disabled: pending || snapshot.busy || snapshot.cursor + 1 >= snapshot.length, onClick: function () { act({ op: 'seek', cursor: snapshot.cursor + 1 }); } }, (globalThis.__dshTavernT?.("common.08fd7662") ?? "撤销回退")));
					};
				}, [PageControlsState]);
				// Avatar({name, size}): a player's face as the chat shows that name (gameFaceUrl), else a stand-in silhouette; on the stage
				// the lease HUD hands the game the stage's own Avatar instead.
				const Avatar = React.useMemo(function () {
					return function TavernGameFace(faceProps) {
						const name = String(faceProps.name || ''), size = Math.max(12, Number(faceProps.size) || 34);
						const [url, setUrl] = React.useState(null);
						React.useEffect(function () {
							let live = true;
							setUrl(null);
							if (name) gameFaceUrl(sessionId, name).then(function (value) { if (live) setUrl(value); });
							return function () { live = false; };
						}, [name]);
						return h('span', { className: 'dsh-tavern-game-face', 'data-face': url ? 'image' : 'placeholder', style: { '--face-size': size + 'px' } },
							url ? h('img', { src: url, alt: '' })
								: h('svg', { viewBox: '0 0 64 64' }, h('circle', { cx: 32, cy: 25, r: 12 }), h('path', { d: 'M9 64c0-15 10-24 23-24s23 9 23 24z' })));
					};
				}, [sessionId]);
				// invalidate(): the view's scene (and page) also read the plugin's own state - a pick, an open sheet - that the game
				// data does not carry; calling it evaluates them again for this game with the same registration and lease. A call after
				// this game's page has gone (another chat, closed) changes nothing.
				const [, setOwnState] = React.useState(0);
				const invalidate = React.useCallback(function () { setOwnState(function (n) { return n + 1; }); }, []);
				const renderProps = snapshot ? { gameId: sessionId, data: snapshot.data, Avatar: Avatar, progress: snapshot.progress, foreground: props.pageHost ? false : snapshot.foreground, page: !!props.pageHost, revision: snapshot.revision, paused: paused, error: error, resume: function () { setError(''); setPaused(false); }, busy: pending || snapshot.busy, prepare: function () { return rpc('gameMode', { op: 'prepare', revision: snapshot.revision }, sessionId); }, advance: function (input) { return act({ op: 'advance', input: input }); }, invalidate: invalidate } : null;
				// presentation 'stage': while a stage consumer is attached, the page host lends the game the
				// stage as one in-memory lease and renders no page; scene null releases it (story returns).
				const stageView = props.pageHost && snapshot ? tavernUiExtensions.gameModeView(snapshot.key) : null;
				const stageCapable = !!(stageView && stageView.stage);
				const watchConsumers = React.useCallback(function (changed) { return stageCapable ? tavernStageLeases.subscribe(sessionId, changed) : function () {}; }, [sessionId, stageCapable]);
				const stageAttached = React.useSyncExternalStore(watchConsumers, function () { return stageCapable && tavernStageLeases.attached(sessionId); });
				// The stage of this card is on but its client has not taken the game yet (a page just loaded): show nothing instead of the
				// page view. The page is for a stage that is off, cannot come (stageClientProblem), refused the game or stood and went.
				const watchStageView = React.useCallback(function (changed) { return stageCapable ? liveTavernView.subscribe(sessionId, changed, [['stage']]) : function () {}; }, [sessionId, stageCapable]);
				const stageWanted = React.useSyncExternalStore(watchStageView, function () {
					if (!stageCapable) return false;
					const state = liveTavernView.getSnapshot(sessionId);
					return state && state.view ? state.view.stage?.stage === true : state?.phase !== 'unavailable';
				});
				const watchStageClient = React.useCallback(function (changed) { return stageCapable ? stageClientProblem.subscribe(changed) : function () {}; }, [stageCapable]);
				const stageBlocked = React.useSyncExternalStore(watchStageClient, function () { return stageCapable && stageClientProblem.get() !== null; });
				const stageDeclined = React.useSyncExternalStore(watchConsumers, function () { return stageCapable && tavernStageLeases.refused(sessionId, { includeOff: true }); });
				const stageStood = React.useRef(false);
				if (stageAttached) stageStood.current = true;
				const stagePending = stageCapable && !stageAttached && !stageStood.current && stageWanted && !stageBlocked && !stageDeclined;
                const pageNeedsCast = stageCapable && !stageAttached && !stagePending;
                // An enabled session already requests the client. Taking a workbench hold on its
                // failure would clear the error, hide this page and release the hold in a loop.
                const pageNeedsHold = pageNeedsCast && !stageWanted;
                React.useEffect(() => pageNeedsHold && typeof galStageHold === 'function' ? galStageHold() : undefined, [pageNeedsHold]);
                if (typeof packUi !== 'undefined') packUi.stageScope.use();
                const castViews = pageNeedsCast && typeof stageViews !== 'undefined' ? stageViews?.lease : null;
                const pageCast = React.useMemo(() => castViews?.pageCast({read:(figures, names) => gameFigureRows(sessionId, figures, names), revision:usePackRevision}), [sessionId, castViews]);
				// The card declares that its new game starts this mode at once (card dsh_tavern.gameMode): the page host creates it
				// with the lobby's own request and shows no lobby; a failed start shows the lobby with the error, to try again.
				const autoStart = props.pageHost && !snapshot && !error && !listBusy && start && modes.some(function (mode) { return mode.key === start; }) ? start : '';
				React.useEffect(function () { if (autoStart) act({ op: 'create', key: autoStart }); }, [autoStart]);
				let leasing = stageCapable && stageAttached, lease = null, sceneError = '';
				if (leasing) {
					const leaseProps = Object.assign({}, renderProps, { GameControls: GameControls, capabilities: stageView.capabilities });
					// game: what the card's own pages on this stage read and drive (DshCardPage.game / advance), the HUD's own values
					// director: the game's own stage director's record shown now (a game declaring director: true; its view's stage), which the
					// stage follows where the scene gives no background, cast, music, weather or look (stage-lease.md §10)
					const game = Object.assign({ key: snapshot.key, revision: renderProps.revision, busy: renderProps.busy, data: renderProps.data, advance: function (input) { return act({ op: 'advance', input: input }, true); } }, snapshot.stage ? { director: snapshot.stage } : {});
					try { const scene = stageView.stage.scene(leaseProps); if (scene) lease = { owner: stageView.owner, scene: scene, hud: stageView.stage.hud, props: leaseProps, game: game }; }
					catch (e) { leasing = false; sceneError = e.message; }
				}
				const publishedRef = React.useRef(null);
				React.useEffect(function () {
					if (lease) { tavernStageLeases.publish(sessionId, lease); publishedRef.current = lease.owner; }
					else if (publishedRef.current) { tavernStageLeases.release(sessionId, publishedRef.current); publishedRef.current = null; }
				});
				React.useEffect(function () {
					return function () { if (publishedRef.current) { tavernStageLeases.release(sessionId, publishedRef.current); publishedRef.current = null; } };
				}, [sessionId]);
				const pageRenderer = snapshot ? tavernUiExtensions.gameModeView(snapshot.key) : modes.map(mode => tavernUiExtensions.gameModeView(mode.key)).find(view => view?.page);
				const pageVisible = Boolean(props.pageHost && !leasing && !stagePending && !autoStart && (snapshot || modes.length || error) && pageRenderer?.page && pageOpen);
				// Esc returns to the tavern (ui-design R6) unless something inside the game took it first; focus moves into the page
				// when it opens and back to 「返回游戏页面」 when it closes. On window, so every document-level Esc (the popup stack,
				// installed lazily with its first popup) runs first.
				React.useEffect(function () {
					if (!pageVisible) return undefined;
					function onKeyDown(event) {
						if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
						event.preventDefault();
						setPageOpen(false);
					}
					window.addEventListener('keydown', onKeyDown);
					return function () { window.removeEventListener('keydown', onKeyDown); };
				}, [pageVisible]);
				const focusPage = React.useCallback(function (node) {
					pageRef.current = node;
					if (node && !node.contains(document.activeElement)) node.focus({ preventScroll: true });
				}, []);
				const focusReturn = React.useCallback(function (node) { if (node) node.focus({ preventScroll: true }); }, []);
				if (leasing || stagePending || autoStart) return null;
				if (!snapshot && !modes.length && !error) return null;
                if (props.pageHost && !pageRenderer?.page) return null;
                if (!props.pageHost && pageRenderer?.page) return null;
				if (!props.pageHost && snapshot?.foreground && !props.foreground) return null;
				if (props.foreground && (!snapshot || props.messageId !== snapshot.foregroundMessageId)) return null;
				const renderer = snapshot && tavernUiExtensions.gameModeView(snapshot.key);
				const viewProps = renderer ? { ...renderProps, ...pageCast, capabilities: renderer.capabilities, ...(props.pageHost ? { GameControls } : {}) } : null;
				const canHostPanels = pageVisible && renderer && !renderer.stage && typeof props.sessions?.refreshProjections === 'function';
				const panelGeneration = modeView?.extensionsVersion === extensionsVersion ? modeView?.generation : undefined;
				const isPanelCurrent = () => panelGeneration === requestedGeneration && panelGeneration === readGeneration.current;
				const actorTraceIds = isPanelCurrent() ? snapshot?.actorTraceIds : undefined;
				const surface = h('section', { className: 'dsh-tavern-game-mode', 'aria-label': (globalThis.__dshTavernT?.("replyObserver.83963737") ?? "自定义玩法"), 'data-revision': snapshot && snapshot.revision },
					error || sceneError ? h('p', { role: 'alert' }, error || sceneError) : null,
					!snapshot && props.pageHost && pageRenderer?.lobby ? h(tavernPluginBoundary(), { owner: pageRenderer.owner }, h(pageRenderer.lobby, { busy: pending || listBusy, start: function (input) { const mode = modes.find(mode => tavernUiExtensions.gameModeView(mode.key) === pageRenderer); if (mode) return act(input === undefined ? { op: 'create', key: mode.key } : { op: 'create', key: mode.key, input: input }); } })) : !snapshot ? h('div', { ref: launchRef }, launchRoot && ReactDOM.createPortal(h(React.Fragment, null,
						h('style', null, ':host{display:block;margin:24px 0}*{box-sizing:border-box}.launch{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:24px;border:1px solid var(--fork-hairline);border-radius:16px;background:var(--fork-surface-2);color:var(--fork-ink);font-family:inherit;font-size:var(--fork-fs-body);line-height:1.6;box-shadow:none}.title{font-size:var(--fork-fs-title);font-weight:650}.hint{color:var(--fork-ink-2);margin-top:4px;font-size:var(--fork-fs-meta)}button{flex-shrink:0;border:1px solid var(--fork-hairline);border-radius:10px;padding:13px 24px;background:var(--fk-current-fill);color:var(--fk-current-onAccent);font-family:inherit;font-weight:650;font-size:var(--fork-fs-body);line-height:1.5;cursor:pointer;box-shadow:none}button:hover{filter:brightness(1.1)}button:focus-visible{outline:var(--fork-focus);outline-offset:4px}button:disabled{filter:var(--fk-current-dim);cursor:wait}@media(max-width:600px){.launch{flex-wrap:wrap;padding:20px}button{width:100%}}'),
						modes.map(function (mode) { return h('div', { key: mode.key, className: 'launch' }, h('div', null, h('div', { className: 'title' }, mode.title), h('div', { className: 'hint' }, (globalThis.__dshTavernT?.("replyObserver.95fd1a31") ?? "准备就绪，开启你的游戏"))), h('button', { type: 'button', disabled: pending, onClick: function () { act({ op: 'create', key: mode.key }); } }, pending ? (globalThis.__dshTavernT?.("replyObserver.82ada826") ?? "正在开启…") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("replyObserver.02bd3fff", { p0: mode.title }) : ('开始 ' + mode.title)))); })), launchRoot)) : null,
					snapshot ? h('div', { className: props.pageHost ? 'dsh-tavern-game-page-content' : undefined },
						props.pageHost ? null : h(GameControls),
						renderer ? h(tavernPluginBoundary(), { owner: renderer.owner, fallback: h('p', null, (globalThis.__dshTavernT?.("replyObserver.225da1f8") ?? "玩法界面出错，请恢复插件")) },
						canHostPanels ? h(TavernGamePageView, { key: snapshot.key, modeKey: snapshot.key, renderer, viewProps, pageRef, sessions: props.sessions, actorTraceIds,
							isCurrent: isPanelCurrent })
							: h(renderer.render, viewProps)) : h('p', null, (globalThis.__dshTavernT?.("replyObserver.d1595caa") ?? "请加载对应的玩法界面插件"))) : null);
                if (!props.pageHost) return surface;
                if (!pageOpen) return h('button', { type: 'button', ref: focusReturn, className: 'dsh-tavern-btn', onClick: function () { setPageOpen(true); } }, (globalThis.__dshTavernT?.("replyObserver.da6efb55") ?? "返回游戏页面"));
                return ReactDOM.createPortal(h('div', { ref: focusPage, tabIndex: -1, className: 'dsh-tavern-game-page', role: 'dialog', 'aria-modal': 'true', 'aria-label': (globalThis.__dshTavernT?.("replyObserver.ef0326c3") ?? "专属游玩页面"), style: { position: 'fixed', zIndex: 10000, background: 'var(--fork-surface)', color: 'var(--fork-ink)', display: 'flex', flexDirection: 'column', overflow: 'hidden' } },
                    h('style', null, '.dsh-tavern-game-page:focus{outline:none}.dsh-tavern-game-page>.page-nav{display:flex;align-items:center;justify-content:space-between;padding:6px 14px;border-bottom:1px solid var(--fork-hairline);font-family:inherit;font-size:var(--fork-fs-meta);flex-shrink:0}.dsh-tavern-game-page button{cursor:pointer}.dsh-tavern-game-page>.dsh-tavern-game-mode{flex:1;min-height:0;width:100%;max-width:none;margin:0;padding:0;display:flex;flex-direction:column;overflow:hidden}.dsh-tavern-game-page>.dsh-tavern-game-mode>.dsh-tavern-game-page-content{flex:1;min-height:0;width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden}'),
                    h('nav', { className: 'page-nav' }, h('strong', null, (globalThis.__dshTavernT?.("replyObserver.33cfcef0") ?? "DSH Tavern · 游戏")), h('button', { type: 'button', className: 'dsh-tavern-btn', onClick: function () { setPageOpen(false); } }, (globalThis.__dshTavernT?.("replyObserver.9d166867") ?? "返回酒馆"))), h(PageControlsState.Provider, { value: controlsRef.current }, surface)), document.body);

			}

            function TavernGamePage(props) {
                const sessionId = String(props.sessionId || '');
                if (!sessionId) return null;
                return React.createElement(TavernGameModeSurface, { key: sessionId, sessionId: sessionId, pageHost: true, sessions: props.sessions });
            }

			function TavernGamePageView({ renderer, modeKey, viewProps, pageRef, sessions, actorTraceIds, isCurrent }) {
				const h = React.createElement, { gameId } = viewProps;
				const title = subagentMenuText("subagentMenu.title", "子代理");
				const panelId = 'dsh-tavern:game-subagents';
				const dialogRef = React.useRef(null), closeRef = React.useRef(null), scrollRef = React.useRef(null);
				const opener = React.useRef(null), currentView = React.useRef(null), releaseOverlay = React.useRef(null);
				const [open, setOpen] = React.useState(false);
				const active = React.useSyncExternalStore(sessions.list.subscribe, () => tavernMainSessionId(sessions)) === gameId;
				const preferences = React.useSyncExternalStore(displayPreferences.subscribe, displayPreferences.snapshot);
				useTavernCardPluginScopes();
				const available = active && preferences?.debugViewEnabled === true
					&& tavernPluginAllowed(renderer.owner, gameId) && Boolean(actorTraceIds?.length);

				const close = React.useCallback(function (restoreFocus) {
					const trigger = opener.current;
					opener.current = null;
					releaseOverlay.current?.();
					releaseOverlay.current = null;
					if (dialogRef.current?.open) dialogRef.current.close();
					if (restoreFocus) (trigger?.isConnected ? trigger : pageRef.current)?.focus({ preventScroll: true });
					setOpen(false);
				}, [pageRef]);

				React.useLayoutEffect(function () {
					const dialog = dialogRef.current;
					setOpen(false);
					return function () {
						currentView.current = null;
						opener.current = null;
						releaseOverlay.current?.();
						releaseOverlay.current = null;
						if (dialog?.open) dialog.close();
					};
				}, [renderer]);
				React.useLayoutEffect(function () {
					currentView.current = { renderer, available, isCurrent };
					if (!available && dialogRef.current?.open) close(active);
				}, [renderer, available, isCurrent, active, close]);

				const hostPanels = React.useMemo(() => Object.freeze(available
					? [Object.freeze({ id: panelId, title, mode: 'readonly' })] : []), [available, title]);
				const openHostPanel = React.useCallback(function (id, options) {
					const dialog = dialogRef.current, page = pageRef.current;
					if (id !== panelId || options?.gameId !== gameId || currentView.current?.renderer !== renderer
						|| !currentView.current.available || !currentView.current.isCurrent() || tavernMainSessionId(sessions) !== gameId
						|| tavernUiExtensions.gameModeView(modeKey) !== renderer || displayPreferences.snapshot()?.debugViewEnabled !== true
						|| !tavernPluginAllowed(renderer.owner, gameId) || !dialog?.isConnected || !page?.isConnected) return false;
					if (dialog.open) return true;
					let focused = document.activeElement;
					while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
					const trigger = options.trigger instanceof HTMLElement ? options.trigger : focused;
					let host = trigger;
					while (host instanceof HTMLElement && !page.contains(host)) host = host.getRootNode().host;
					opener.current = host instanceof HTMLElement ? trigger : page;
					try { dialog.showModal(); }
					catch (_) { opener.current = null; return false; }
					const remove = overlayPush({ nodes: () => [dialog], close: () => close(true) });
					function keepEscape(event) {
						if (event.key !== 'Escape' || !dialog.contains(event.target)) return;
						if (event.isComposing) event.preventDefault();
						event.stopImmediatePropagation();
					}
					window.addEventListener('keydown', keepEscape, true);
					releaseOverlay.current = function () {
						window.removeEventListener('keydown', keepEscape, true);
						remove();
					};
					closeRef.current?.focus({ preventScroll: true });
					setOpen(true);
					return true;
				}, [renderer, sessions, gameId, modeKey, pageRef, close]);
				const isHostPanelOpen = React.useCallback(() => currentView.current?.renderer === renderer && dialogRef.current?.open === true, [renderer]);
				React.useEffect(() => {
					if (typeof document === 'undefined' || !document.documentElement) return undefined;
					document.documentElement.classList.toggle('dsh-tavern-game-host-open', open);
					return () => document.documentElement.classList.remove('dsh-tavern-game-host-open');
				}, [open]);
				// Overlay state stays local to the host. Capture listeners can check it synchronously.
				const view = React.useMemo(() => h(renderer.render, { ...viewProps, hostPanels, openHostPanel, isHostPanelOpen }),
					[renderer, viewProps, hostPanels, openHostPanel, isHostPanelOpen]);
				const titleId = React.useId();
				return h(React.Fragment, null, view, ReactDOM.createPortal(h('dialog', {
					ref: dialogRef, className: 'dsh-tavern-prompt dsh-tavern-game-host-panel', 'aria-labelledby': titleId,
					role: open ? 'dialog' : undefined, 'aria-modal': open ? 'true' : undefined,
					onCancel: event => { event.preventDefault(); close(true); },
					onClose: () => { if (!dialogRef.current?.open && releaseOverlay.current) close(true); },
					onKeyDown: event => {
						event.stopPropagation();
						if (event.key !== 'Tab') return;
						if (event.target === (event.shiftKey ? closeRef.current : scrollRef.current)) {
							event.preventDefault();
							(event.shiftKey ? scrollRef.current : closeRef.current).focus({ preventScroll: true });
						}
					},
				}, h('div', { className: 'dsh-tavern-prompt-panel' },
					h('header', { className: 'dsh-tavern-game-host-panel-header' },
						h('h2', { className: 'dsh-tavern-prompt-title', id: titleId }, title),
						h('button', { type: 'button', ref: closeRef, className: 'dsh-tavern-btn', onClick: () => close(true) },
							(globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"))),
					h('div', { className: 'dsh-tavern-game-host-panel-scroll', ref: scrollRef, tabIndex: 0 },
						open && available ? h(TavernGamePageSubagents, { sessions, sessionId: gameId, actorTraceIds }) : null))),
				document.body));
			}

			function TavernComposerSlot(props) {
				useTavernUiExtensions();
				const sessionId = String(props.sessionId || "");
				const live = useLiveTavernView(sessionId, "composer-slot", [["mode"]]);
				const mode = live && live.view && typeof live.view.mode === "string" ? live.view.mode : "";
				const matchingSlots = mode === ""
					? []
					: tavernUiExtensions.composerSlots().filter(function (slot) {
						return (slot.modes.indexOf(mode) >= 0 || (mode === "story" || mode === "script") && slot.modes.indexOf("play") >= 0) &&
							tavernPluginAllowed(slot.owner, sessionId);
					});
				const busy = props.useSession(function (snapshot) { return snapshot.running === true; });

				const { Wait } = tavernCardPluginScopes.surface(sessionId);
				if (sessionId === "" || !Wait && matchingSlots.length === 0) return null;
				const h = React.createElement;
				return h(React.Suspense, { fallback: null, key: sessionId }, Wait ? h(Wait) : matchingSlots.map(function (slot) {
					const fallback = h("div", { className: "dsh-tavern-plugin-slot-error" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dc3bee3a", { p0: slot.owner }) : ("插件 " + slot.owner + " 的界面出错了")));
					return h("div", { key: JSON.stringify([tavernCardPluginScopes.surface(sessionId, slot.owner).key, slot.key, slot.registration]), className: "dsh-tavern-composer-slot", "data-plugin-draft": "", "data-plugin": slot.owner },
						h(tavernPluginBoundary(), { owner: slot.owner, fallback: fallback },
							h(slot.render, { sessionId: sessionId, busy: busy === true })));
				}));
			}

			// Compact composer tools (tavernUi.registerComposerTool, apiVersion 10): rendered into
			// the host's trailing control row instead of the dock above the input card, so an
			// icon like the plot compass never claims a row of its own.
			function TavernComposerTools(props) {
				useTavernUiExtensions();
				const sessionId = String(props.sessionId || "");
				const live = useLiveTavernView(sessionId, "composer-slot", [["mode"]]);
				const mode = live && live.view && typeof live.view.mode === "string" ? live.view.mode : "";
				const matchingTools = mode === ""
					? []
					: tavernUiExtensions.composerTools().filter(function (tool) {
						return (tool.modes.indexOf(mode) >= 0 || (mode === "story" || mode === "script") && tool.modes.indexOf("play") >= 0) &&
							tavernPluginAllowed(tool.owner, sessionId);
					});
				const busy = props.useSession(function (snapshot) { return snapshot.running === true; });

				const { Wait } = tavernCardPluginScopes.surface(sessionId);
				if (sessionId === "" || !Wait && matchingTools.length === 0) return null;
				const h = React.createElement;
				return h(React.Suspense, { fallback: null, key: sessionId }, Wait ? h(Wait) : matchingTools.map(function (tool) {
					return h("div", { key: JSON.stringify([tavernCardPluginScopes.surface(sessionId, tool.owner).key, tool.key, tool.registration]), className: "dsh-tavern-composer-tool", "data-plugin-draft": "", "data-plugin": tool.owner },
						h(tavernPluginBoundary(), { owner: tool.owner, fallback: null },
							h(tool.render, { sessionId: sessionId, busy: busy === true })));
				}));
			}

			function register(input) {
				const slots = input.slots;

				input.ctx.effect(function () {
					return slots.inject("conversation.input.dock", function () {
						return slots.register({ name: "conversation.input.dock", id: "dsh-tavern-reply-observer", order: -300, label: (globalThis.__dshTavernT?.("replyObserver.d57201ee") ?? "回复观察") }, TavernReplyObserver);
					});
				}, "dsh-tavern: reply observer");
				input.ctx.effect(function () {
					return slots.inject("conversation.input.dock", function () {
						return slots.register({ name: "conversation.input.dock", id: "dsh-tavern-plugin-slot", order: -290, label: (globalThis.__dshTavernT?.("replyObserver.bb2da682") ?? "插件停靠区") }, TavernComposerSlot);
					});
				}, "dsh-tavern: plugin composer slot");
				// The compact tool row lives inside the input card (before submit), so plugins that
				// only need an icon there never occupy a dock row.
				input.ctx.effect(function () {
					return slots.inject("conversation.input.right", function () {
						return slots.register({ name: "conversation.input.right", id: "dsh-tavern-plugin-tool", order: -290, label: (globalThis.__dshTavernT?.("replyObserver.da76c7cc") ?? "插件工具") }, TavernComposerTools);
					});
				}, "dsh-tavern: plugin composer tools");
				return function () {};
			}

			return Object.freeze({ register: register, tavernReplyState: tavernReplyState, GamePage: TavernGamePage, GameModeSurface: TavernGameModeSurface });
		}
		const tavernReplyObserverFeature = createTavernReplyObserverFeatureModule();

