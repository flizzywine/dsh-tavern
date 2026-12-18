		function createTavernScriptExecutionModule(options) {
			const hostWindow = options && options.window || window;
			const invoke = options && options.rpc || rpc;
			const signals = options && options.signals || tavernSessionSignals;
			const invalidate = options && options.invalidate || function (sessionId) { liveTavernView.invalidate(sessionId); };
			const createRuntime = options && options.createRuntime || createTavernHelperScriptRuntime;
			const requestTimeoutMs = Math.max(100, Number(options && (options.requestTimeoutMs || options.pollRequestTimeoutMs)) || 15000);
			const startHeartbeat = options && options.startHeartbeat || (typeof hostWindow.setInterval === "function" ? function (run, delay) { return hostWindow.setInterval(run, delay); } : null);
			const stopHeartbeat = options && options.stopHeartbeat || (typeof hostWindow.clearInterval === "function" ? function (timer) { hostWindow.clearInterval(timer); } : function () {});
			const heartbeatIntervalMs = Math.max(1000, Number(options && options.heartbeatIntervalMs) || 10000);
			let foreground = true;
			let runtime = null;
			let lease = null;
			// A visible desktop page executes card scripts itself; a hidden page
			// or a phone lets the server run them (the page keeps its card UI).
			const mobileDevice = /Android|iPhone|iPad|iPod|Mobile/i.test(String(hostWindow.navigator && hostWindow.navigator.userAgent || ""));
			function pageVisible() {
				const documentState = hostWindow.document && hostWindow.document.visibilityState;
				return documentState !== "hidden";
			}
			function pageActive() {
				return foreground && !mobileDevice && pageVisible();
			}
			let stopVisibility = null;
			let workStop = null;
				let heartbeatTimer = null;
				let claimRetryTimer = null;
			let releaseBarrier = Promise.resolve();
			let releasesPending = 0;
			let claimBusy = null;
            let delivery = null;
			let claimRequested = false;
			let claimRetryCount = 0;
			let active = false;
			let ownershipKnown = false;
			let input = null;

			function runtimeView(view) {
				if (active) return view;
				// Wait for the first claim before evaluating any scripts. Once another
				// browser owns settlement, this page still needs its own interactive UI.
				if (!ownershipKnown) return Object.assign({}, view || {}, { tavernHelperScripts: [], tavernMvuRuntime: null });
				return Object.assign({}, view || {}, { tavernScriptRuntimeMode: "viewer", tavernMvuRuntime: null });
			}
			function hasActiveXiaobaixTasks(view) {
				const raw = view && view.tavernHelper && view.tavernHelper.xiaobaixTasks;
				const tasks = Array.isArray(raw) ? raw : (raw && typeof raw === "object" && Array.isArray(raw.tasks) ? raw.tasks : null);
				return Boolean(tasks && tasks.some(function (task) { return task && typeof task === "object" && task.disabled !== true; }));
			}
			function hasScriptRuntime(view) {
				return Boolean(
					(Array.isArray(view && view.tavernHelperScripts) && view.tavernHelperScripts.length > 0)
					|| (view && view.tavernMvuRuntime && view.tavernMvuRuntime.owner === "official")
					|| (view && view.tavernScriptRuntimeMode !== "viewer" && hasActiveXiaobaixTasks(view))
				);
			}
			function releaseLease(previousLease) {
				if (!previousLease || !previousLease.sessionId) return Promise.resolve();
				releasesPending += 1;
				const request = Promise.resolve(invoke("releaseTavernHelperRuntime", { runtimeId: previousLease.id }, previousLease.sessionId, { keepalive: true }))
					.catch(function () {})
					.finally(function () { releasesPending -= 1; });
				releaseBarrier = Promise.all([releaseBarrier, request]).then(function () {});
				return request;
			}
			// CHAT_CHANGED owns chat-level initialization, including [InitVar].
			// Keep its result tied to the lease, chat and sandbox document that ran it.
			let chatInitialization = null;
			let activationSequence = 0;
			const chatInitDelays = [1500, 4000, 9000];
			function clearChatInitTimer(state) {
				if (state?.timer != null) hostWindow.clearTimeout(state.timer);
				if (state) state.timer = null;
			}
			function resetChatInitialization() {
				clearChatInitTimer(chatInitialization);
				chatInitialization = null;
			}
			function currentChatInitialization(inspection = runtime?.inspect()) {
				const state = chatInitialization;
				return active && state && state.lease === lease && state.documentToken === inspection?.documentToken
					&& state.chatId === String(input?.view?.chatId || "") ? state : null;
			}
			function needsChatVariables(loadState) {
				return loadState?.phase === "evaluating" || loadState?.phase === "error";
			}
			function scheduleChatInitialization(state) {
				if (currentChatInitialization() !== state || state.timer !== null || state.work || delivery) return;
				if (state.phase !== "failed" && !state.needsVariables) return;
				const delay = chatInitDelays[state.retries];
				if (delay === undefined) return;
				state.timer = hostWindow.setTimeout(function () {
					state.timer = null;
					if (currentChatInitialization() !== state || delivery) return;
					state.retries += 1;
					void announceChat(state, true).catch(function () {});
				}, delay);
			}
			function announceChat(state, force = false) {
				if (currentChatInitialization() !== state || delivery) return Promise.resolve();
				if (state.work) return state.work;
				const currentRuntime = runtime, context = input.view.tavernHelper;
				const activation = state.activation;
				state.phase = "running";
				state.work = Promise.resolve().then(async function () {
					if (currentChatInitialization() !== state) return;
					// MVU ignores a repeat of the same chat ID. Reset it with an empty
					// ID first so the retry applies the current chat's initial variables.
					if (force) await currentRuntime.emit("CHAT_CHANGED", [""], context);
					if (currentChatInitialization() === state) {
						await currentRuntime.emit("CHAT_CHANGED", [state.chatId], context, undefined, undefined, activation);
					}
				}).then(function () {
					if (currentChatInitialization() === state) {
						state.phase = "ready";
						if (state.activation === activation) state.activation = undefined;
					}
				}, function (error) {
					if (currentChatInitialization() === state) {
						state.phase = "failed";
						state.error = String(error?.message || error);
					}
					throw error;
				}).finally(function () {
					state.work = null;
					if (currentChatInitialization() !== state) return;
					if (state.phase === "failed" && state.retries === chatInitDelays.length && input.view.tavernMvuRuntime?.owner === "official") {
						options?.onMvuLoadState?.({ phase: "error", canRetry: false, error: state.error });
					}
					scheduleChatInitialization(state);
					void claimWork();
				});
				return state.work;
			}
			function dispose() {
				resetChatInitialization();
				const previousLease = lease;
				lease = null;
                delivery = null;
				input = null;
				active = false;
				ownershipKnown = false;
					claimRequested = false;
					claimRetryCount = 0;
					if (claimRetryTimer !== null) hostWindow.clearTimeout(claimRetryTimer);
					claimRetryTimer = null;
				if (workStop) workStop();
				workStop = null;
				if (heartbeatTimer !== null) stopHeartbeat(heartbeatTimer);
				heartbeatTimer = null;
				if (stopVisibility) stopVisibility();
				stopVisibility = null;
				if (runtime) runtime.dispose();
				runtime = null;
				options?.onButtons?.([]);
				if (options && options.onMvuLoadState) options.onMvuLoadState(null);
				releaseLease(previousLease);
			}
			function ensureRuntime(sessionId) {
				if (runtime) return runtime;
				lease = { sessionId: sessionId, id: hostWindow.crypto && typeof hostWindow.crypto.randomUUID === "function" ? hostWindow.crypto.randomUUID() : String(Date.now()) + ":" + String(Math.random()) };
				const currentLease = lease;
				runtime = createRuntime({
					window: hostWindow, rpc: invoke, onMutation: invalidate, foreground: foreground, executeSlash: options.executeSlash,
					onButtons: function (buttons) { if (lease === currentLease) options?.onButtons?.(buttons); },
					onMvuLoadState: function (state) {
						if (lease !== currentLease) return;
						if (options && options.onMvuLoadState) options.onMvuLoadState(state);
						const initialization = currentChatInitialization();
						if (initialization) {
							initialization.needsVariables = needsChatVariables(state);
							if (initialization.phase !== "failed" && !initialization.needsVariables) clearChatInitTimer(initialization);
							scheduleChatInitialization(initialization);
						}
						void claimWork();
					},
					onReady: function (readySessionId) {
						if (lease !== currentLease || !active || !readySessionId || !input || input.sessionId !== readySessionId) return;
						const chatId = String(input.view?.chatId || "");
						if (!chatId) { void claimWork(); return; }
						const inspection = runtime.inspect(), current = currentChatInitialization(inspection);
						if (current) return current.work;
						resetChatInitialization();
						chatInitialization = { lease, chatId, documentToken: inspection.documentToken, phase: "waiting",
							needsVariables: needsChatVariables(inspection.mvuLoadState), retries: 0, timer: null, work: null, error: "" };
						return announceChat(chatInitialization);
					}
				});
				if (signals && typeof signals.subscribe === "function") {
					workStop = signals.subscribe(sessionId, "runtime-work", function () { void claimWork(); }, function (error) { console.warn("Tavern Script signal 连接正在恢复", error); }, function () { void claimWork(); });
				}
				return runtime;
			}
				function invokeWithDeadline(method, currentLease, inspection, extra) {
				const Controller = hostWindow.AbortController;
				const controller = typeof Controller === "function" ? new Controller() : null;
				let deadlineTimer = null;
				const request = Promise.resolve().then(function () {
						return invoke(method, Object.assign({ runtimeId: currentLease.id, ready: tavernScriptRuntimeReady(inspection), ...(inspection.initializationError ? { initializationError: inspection.initializationError } : {}) }, extra || {}), currentLease.sessionId, controller ? { signal: controller.signal } : undefined);
				});
				const deadline = new Promise(function (_resolve, reject) {
					deadlineTimer = hostWindow.setTimeout(function () {
						if (controller) controller.abort();
						reject(new Error((globalThis.__dshTavernT?.("scriptExecution.f0f4247f") ?? "Tavern Script Host 请求超时")));
					}, requestTimeoutMs);
				});
				return Promise.race([request, deadline]).finally(function () {
					if (deadlineTimer !== null) hostWindow.clearTimeout(deadlineTimer);
				});
				}
				function scheduleClaimRetry(currentLease) {
					if (lease !== currentLease || claimRetryTimer !== null) return;
					const delay = Math.min(2000, 250 * Math.pow(2, Math.min(3, claimRetryCount++)));
					claimRetryTimer = hostWindow.setTimeout(function () {
						claimRetryTimer = null;
						if (lease === currentLease) void claimWork();
					}, delay);
				}
            function recoverExecution(work) {
                if (delivery !== work || lease !== work.lease) return;
                const next = input;
                dispose();
                if (next) sync(next.sessionId, next.view);
            }
            async function deliverWork(work) {
                if (delivery !== work || lease !== work.lease || work.busy) return;
                work.busy = true;
                const identity = { eventId: work.event.id, leaseToken: work.token };
                try {
                    if (work.query || (work.phase === "executing" && !work.receipt)) {
                        const state = await invokeWithDeadline("getTavernScriptWorkState", work.lease, work.runtime.inspect(), Object.assign({}, identity, {
                            keepAlive: Boolean(work.receipt || (work.runtime.eventResponsive && work.runtime.eventResponsive(work.event.id)))
                        }));
                        if (delivery !== work) return;
                        work.query = false;
                        if (state && state.phase === "completed") { delivery = null; scheduleClaimRetry(work.lease); return; }
                        if (!state || state.phase === "unknown") { recoverExecution(work); return; }
                    }
                    if (work.phase === "starting") {
                        const started = await invokeWithDeadline("startTavernScriptWork", work.lease, work.runtime.inspect(), identity);
                        if (delivery !== work) return;
                        if (!started || !started.started) { recoverExecution(work); return; }
                        work.phase = "executing";
                        Promise.resolve().then(function () {
                            return work.runtime.emit(work.event.name, work.event.args, work.event.context, work.diagnostics, work.event.id);
                        }).then(function (args) {
                            work.receipt = Object.assign({}, identity, { args: args, diagnostics: work.diagnostics });
                        }, function (error) {
                            if (error && error.code === "TAVERN_SCRIPT_RUNTIME_UNREACHABLE") { recoverExecution(work); return; }
                            work.receipt = Object.assign({}, identity, { args: work.event.args, error: String(error && error.message || error), diagnostics: work.diagnostics });
                        }).then(function () { if (delivery === work) void deliverWork(work); });
                    }
                    if (work.receipt && delivery === work) {
                        work.phase = "receipt";
                        // Retry this exact outcome. A lost HTTP response is not a script failure.
                        work.query = true;
                        const result = await invokeWithDeadline("completeTavernHelperEvent", work.lease, work.runtime.inspect(), work.receipt);
                        if (delivery !== work) return;
                        if (result && result.completed === true) { delivery = null; scheduleClaimRetry(work.lease); }
                        else if (result && result.completed === false) recoverExecution(work);
                    }
                } catch (error) {
                    if (delivery === work) console.warn("Tavern Script 回执待确认，将查询同一任务", error);
                } finally {
                    work.busy = false;
                    if (delivery === work) scheduleClaimRetry(work.lease);
                    else if (options && options.onIdle) options.onIdle();
                }
            }
				async function claimWork() {
				if (!lease || !runtime || !input || !input.sessionId || !hasScriptRuntime(input.view)) return;
				const currentLease = lease;
				const currentRuntime = runtime;
                if (delivery && delivery.lease === currentLease) { void deliverWork(delivery); return; }
				if (claimBusy === currentLease) { claimRequested = true; return; }
				claimBusy = currentLease;
					let currentEvent = null;
					let leaseToken = "";
				const diagnostics = [];
				try {
					if (releasesPending > 0) await releaseBarrier;
					if (lease !== currentLease) return;
					// A ready viewer cannot advertise settlement readiness: promotion
					// rebuilds the sandbox with the official core before accepting work.
					let inspection = ownershipKnown && !active ? { scripts: [] } : currentRuntime.inspect();
					const official = input.view?.tavernMvuRuntime?.owner === "official" && Boolean(input.view.chatId);
					const initialization = currentChatInitialization(inspection);
					if (initialization?.phase === "waiting" || (initialization?.activation && initialization.phase === "ready")) {
						void announceChat(initialization).catch(function () {});
					}
					else if (initialization) scheduleChatInitialization(initialization);
					// InitVar and other CHAT_CHANGED writes must finish before the host reserves an MVU draft.
					if (official && initialization?.phase !== "ready") {
						inspection = { ...inspection, mvuDataReady: false };
						if (initialization?.phase === "failed" && initialization.retries === chatInitDelays.length
							&& !initialization.timer && !inspection.initializationError) inspection.initializationError = initialization.error;
					}
					const visible = pageVisible();
					const result = await invokeWithDeadline("claimTavernScriptWork", currentLease, inspection, {contextBaseline: inspection.contextBaseline || {workContextVersion:1,full:true}, foreground: foreground, pageActive: pageActive(), pageVisible: visible});
					if (lease !== currentLease) {
						if (result && result.active) releaseLease(currentLease);
						return;
					}
					if (result && (result.active || result.serverManaged)) claimRetryCount = 0;
					else if (pageActive()) scheduleClaimRetry(currentLease);
					if (!ownershipKnown || Boolean(result && result.active) !== active) {
						ownershipKnown = true;
						active = Boolean(result && result.active);
						resetChatInitialization();
						currentRuntime.sync(input.sessionId, runtimeView(input.view));
					}
						currentEvent = result && result.event;
						leaseToken = String(result && result.leaseToken || "");
                        const currentInspection = currentEvent ? currentRuntime.inspect() : null;
                        const lifecycleReady = !currentEvent || currentEvent.name !== "CHAT_CREATED" || Boolean(initialization
                            && initialization.chatId === String(input.view?.chatId || "")
                            && initialization.phase === "ready"
                            && currentChatInitialization(currentInspection) === initialization);
                        const documentReady = lifecycleReady && (!official || (currentInspection && initialization && currentChatInitialization(currentInspection) === initialization
                            && initialization.phase === "ready" && tavernScriptRuntimeReady(currentInspection)));
                        if (active && currentEvent && documentReady) {
                            delivery = { lease: currentLease, runtime: currentRuntime, event: currentEvent, token: leaseToken, diagnostics: diagnostics, phase: "starting", busy: false };
                            void deliverWork(delivery);
                        } else if (active && currentEvent && currentEvent.name === "CHAT_CREATED") {
                            // Ownership is ready but CHAT_CHANGED has not completed
                            // yet. Keep the offered creation lease and retry after
                            // the normal chat announcement finishes.
                            scheduleClaimRetry(currentLease);
                        }
				} catch (error) {
					if (lease !== currentLease) return;
					console.warn("Tavern Helper 生命周期同步失败", error);

						scheduleClaimRetry(currentLease);
				} finally {
					if (claimBusy === currentLease) claimBusy = null;
					if (lease === currentLease && claimRequested) { claimRequested = false; void claimWork(); }
                        else if (options && options.onIdle) options.onIdle();
				}
			}
			function sync(sessionId, view) {
				const nextSessionId = String(sessionId || "");
				// An automatic card reload will replace the Helper lifecycle. Wait
				// for its committed view before scripts initialize or write variables.
				if (!nextSessionId || view?.cardUpdate?.autoReloading || !hasScriptRuntime(view)) { dispose(); return; }
				if (input && input.sessionId !== nextSessionId) dispose();
				if (chatInitialization && chatInitialization.chatId !== String(view?.chatId || "")) resetChatInitialization();
				const currentRuntime = ensureRuntime(nextSessionId);
				input = { sessionId: nextSessionId, view: view };
				currentRuntime.sync(nextSessionId, runtimeView(view));
				// Claim also renews the lease and recovers work when its signal was lost.
				if (heartbeatTimer === null && startHeartbeat) heartbeatTimer = startHeartbeat(function () { void claimWork(); }, heartbeatIntervalMs);
				if (stopVisibility === null && hostWindow.document && typeof hostWindow.document.addEventListener === "function") {
					const onVisibility = function () {
						if (pageVisible()) {
							claimRetryCount = 0;
							if (claimRetryTimer !== null) { hostWindow.clearTimeout(claimRetryTimer); claimRetryTimer = null; }
						}
						void claimWork();
					};
					hostWindow.document.addEventListener("visibilitychange", onVisibility);
					stopVisibility = function () { hostWindow.document.removeEventListener("visibilitychange", onVisibility); };
				}
				void claimWork();
			}
			function reactivateChat() {
				if (!runtime || !active || !input) return Promise.resolve();
				const state = chatInitialization;
				if (!state || currentChatInitialization() !== state) return Promise.resolve();
				// The runtime may stay alive while its session is in the background.
				// Re-announce CHAT_CHANGED when that retained chat becomes current
				// again so its chat_changed tasks rebuild listeners and instances.
				if (!foreground || state.activation !== undefined) return Promise.resolve();
				state.activation = ++activationSequence;
				state.retries = 0;
				clearChatInitTimer(state);
				return announceChat(state).catch(function () {});
			}
			return Object.freeze({
				sync: sync, dispose: dispose,
				parseMvuMessage: function (message, baseline, lifecycleRevision) {
					if (!runtime) throw new Error((globalThis.__dshTavernT?.("common.d62b4a33") ?? "人物卡脚本尚未运行"));
					return runtime.parseMvuMessage(message, baseline, lifecycleRevision);
				},
                setForeground: function (value) {
					const changed = foreground !== value;
					foreground = value;
					if (!value && chatInitialization) chatInitialization.activation = undefined;
					if (runtime && runtime.setForeground) runtime.setForeground(value);
					if (changed && lease) void claimWork();
				},
				reactivate: reactivateChat,
				retryMvuLoad: function () { return Boolean(runtime && active && runtime.retryMvuLoad()); },
				triggerButton: function (scriptId, name) {
					if (!runtime || !ownershipKnown) return Promise.reject(new Error((globalThis.__dshTavernT?.("scriptExecution.e218d796") ?? "人物卡脚本尚未加载完成")));
					return runtime.triggerButton(scriptId, name);
				},
				inspect: function () { return { active: active, busy: Boolean(delivery || claimBusy), input: input, runtime: runtime && runtime.inspect() }; }
			});
		}

		function tavernScriptRuntimeReady(inspection) {
			if (inspection && (inspection.initializationError || inspection.mvuDataReady === false)) return false;
			const scripts = inspection && Array.isArray(inspection.scripts) ? inspection.scripts : [];
			return scripts.length > 0 && scripts.every(function (script) {
				if (script && script.id === "__dsh_official_mvu__" && script.initializationFailed === true) return false;
				return script && (script.subscriptionsReady === true || script.initializationFailed === true);
			});
		}

		// The selected game's executor belongs to the plugin, not its disposable header.
		// Descendants share their owner; unfinished games retain separate sandboxes until idle.
		// @include full-template-executor.js

		// @include modules/session-resource-retention.js
		const tavernSessionRetention = createTavernSessionRetention({ window: window });
		let parseTavernMessageMvu;

		function createTavernScriptSessionOwner(options) {
			const hostWindow = options.window || window;
			const sessions = options.sessions;
			const views = options.liveView || liveTavernView;
			const transition = options.transition || tavernSessionTransition;
			const retention = options.retention || (options.window ? createTavernSessionRetention({ window: hostWindow, now: options.now, durationMs: options.retentionMs }) : tavernSessionRetention);
			const listeners = new Set(), records = new Map();
			let snapshot = { sessionId: "", loadState: null, buttons: [] };
			let current = null, stopSessions = null, stopTransition = null, stopInitialVisible = null;
			let started = false, observing = false, waitingInitialVisible = false;
			function publish() {
				snapshot = { sessionId: current ? current.sessionId : "", loadState: current ? current.loadState : null, buttons: current?.buttons || [] };
				listeners.forEach(function (listener) { listener(); });
			}
			function ownerOfSession(sessionId) {
				let id = String(sessionId || "");
				const seen = new Set();
				while (id) {
					if (seen.has(id) || seen.size >= 32) return "";
					seen.add(id);
					const address = sessions.subagentAddress(id);
					if (!address) return id;
					if (address.childSessionId !== id) return "";
					id = String(address.parentSessionId || "");
				}
				return "";
			}
			function selectedOwner() {
				const id = ownerOfSession(tavernMainSessionId(sessions));
				return retention.isDiscarded(id) ? "" : id;
			}
			function release(record) {
				if (records.get(record.sessionId) !== record) return;
				records.delete(record.sessionId);
				const wasCurrent = current === record;
				if (wasCurrent) {
					current = null;
					hostWindow.__dshTavernSelectedSessionId = "";
				}
				if (record.stopRetention) record.stopRetention();
				if (record.stopView) record.stopView();
				if (views.evict) views.evict(record.sessionId);
				record.execution.dispose();
				record.templatePanel.dispose();
				if (wasCurrent) publish();
			}
			function retire(record) {
                if (records.get(record.sessionId) !== record) return;
                retention.busy(record.sessionId, function () {
                    const state = record.viewState, view = state && state.view || {}, activity = view.activity || {};
                    return !record.fresh || !state || (state.phase !== "ready" && state.phase !== "unavailable")
                        || sessions.list.getSnapshot().byId?.[record.sessionId]?.running === true
                        || activity.busy || activity.phase === "pending" || activity.phase === "running"
                        || view.settleStatus === "running" || record.execution.inspect().busy;
                });
            }
			function syncVirtualDom(record) {
				if (typeof syncStVirtualDomState !== "function") return;
				const target = record || current;
				const sid = target ? target.sessionId : "";
				const generating = Boolean(sid && (target.foregroundRunning || sessions.list.getSnapshot().byId?.[sid]?.running === true));
				const view = target && target.viewState && target.viewState.phase === "ready" ? (target.viewState.view || {}) : null;
				const helper = view && view.tavernHelper && typeof view.tavernHelper === "object" ? view.tavernHelper : null;
				const character = (helper && helper.character) || (view && view.character) || undefined;
				const userAvatar = (helper && helper.userAvatar !== undefined ? helper.userAvatar : undefined)
					?? (view && view.userAvatar !== undefined ? view.userAvatar : undefined);
				const invokeRpc = options.rpc || rpc;
				syncStVirtualDomState({
					generating: generating,
					character: character,
					userAvatar: userAvatar,
					onStopGeneration: sid ? function () {
						Promise.resolve(invokeRpc("interruptTurn", {}, sid)).catch(function () {});
						Promise.resolve(invokeRpc("stopAllTavernHelperGeneration", {}, sid)).catch(function () {});
					} : null,
					onStartNewChat: sid ? function () {
						if (typeof options.executeSlash === "function") {
							Promise.resolve(options.executeSlash("/newchat", sid)).catch(function () {});
						} else if (hostWindow && typeof hostWindow.dispatchEvent === "function" && typeof hostWindow.CustomEvent === "function") {
							hostWindow.dispatchEvent(new hostWindow.CustomEvent("dsh-tavern-st-start-new-chat", { detail: { sessionId: sid } }));
						}
					} : null
				}, { window: hostWindow, document: hostWindow && hostWindow.document });
			}
			function syncView(record) {
				if (records.get(record.sessionId) !== record) return;
				if (current === record && transition.getSnapshot()) return;
				const state = record.viewState;
				if (state && state.phase === "ready") {
					const view = state.view || {};
					// Cold getSession may ship stub Helper floors; wait for hydration before scripts.
					if (!view.historyWindow?.onDemand && !view.tavernHelper?.historyAccess && (view.historyWindow || view.tavernHelper && view.tavernHelper.messagesPending)) {
						retire(record);
						return;
					}
					if (
						(view.tavernRuntimePolicy?.stCompat === true || view.tavernHelper?.stCompat === true)
						&& hostWindow && hostWindow.__dshStCompat && hostWindow.__dshStCompat.lwb
						&& typeof hostWindow.__dshStCompat.lwb.ensureHostInstalled === "function"
					) {
						try { hostWindow.__dshStCompat.lwb.ensureHostInstalled(hostWindow); } catch (_) {}
					}
					record.execution.sync(record.sessionId, view);
					record.templatePanel.sync(record.sessionId, view);
					if (current === record) syncVirtualDom(record);
				}
				retire(record);
			}
			function createRecord(sessionId) {
				const record = { sessionId: sessionId, viewState: null, loadState: null, buttons: [], fresh: false, foregroundRunning: sessions.list.getSnapshot().byId?.[sessionId]?.running === true, stopView: null };
				record.templatePanel = createServerTemplatePanel({ window: hostWindow, rpc: options.rpc || rpc, isActive: () => current === record && tavernMainSessionId(sessions) === record.sessionId });
				record.execution = (options.createExecution || createTavernScriptExecutionModule)({
					window: hostWindow, rpc: options.rpc || rpc, executeSlash: options.executeSlash,
					signals: options.signals || tavernSessionSignals,
					invalidate: function (id) { views.invalidate(id); },
					onIdle: function () { retire(record); },
					onButtons: function (buttons) {
						record.buttons = buttons;
						if (current === record) publish();
					},
					onMvuLoadState: function (state) {
						record.loadState = state;
						if (current === record) publish();
					}
				});
				records.set(sessionId, record);
				record.stopRetention = retention.hold(sessionId, record, function () { release(record); });
				return record;
			}
			function select() {
				if (!observing) return;
				const sessionId = selectedOwner();
				// Foreground completion can start settlement before its view signal
				// arrives. Refresh before retiring a retained executor.
				records.forEach(function (record) {
					const running = sessions.list.getSnapshot().byId?.[record.sessionId]?.running === true;
					if (record.foregroundRunning && !running && record !== current) {
						record.fresh = false;
						views.invalidate(record.sessionId);
					}
					record.foregroundRunning = running;
					retire(record);
				});
				if ((current ? current.sessionId : "") === sessionId) {
                    // Child agents keep the root executor alive, but its card UI
                    // belongs only to the actual root conversation surface.
                    const visible = tavernMainSessionId(sessions) === sessionId;
                    if (current?.execution.setForeground) current.execution.setForeground(visible);
                    if (current && !visible) current.templatePanel.close();
                    syncVirtualDom(current);
                    return;
                }
				const previous = current;
                if (previous) previous.templatePanel.close();
                if (previous && previous.execution.setForeground) previous.execution.setForeground(false);
				retention.select(sessionId);
				hostWindow.__dshTavernSelectedSessionId = sessionId;
				current = sessionId ? records.get(sessionId) || createRecord(sessionId) : null;
                if (current && current.execution.setForeground) current.execution.setForeground(tavernMainSessionId(sessions) === sessionId);
				if (current && typeof current.execution.reactivate === "function") void current.execution.reactivate();
				if (previous) {
					// Do not retire from a cached idle view: the settlement-start
					// notification may still be in flight when navigation happens.
					previous.fresh = false;
					retire(previous);
					views.invalidate(previous.sessionId);
				}
				if (current && !current.stopView) {
					const record = current;
					record.stopView = views.subscribe(sessionId, function (state) {
						if (records.get(sessionId) !== record) return;
						record.viewState = state;
						record.fresh = true;
						syncView(record);
					});
				}
				syncVirtualDom(current);
				if (previous && current && previous.sessionId !== current.sessionId && typeof notifyStVirtualDomNewChat === "function") {
					notifyStVirtualDomNewChat({ sessionId: current.sessionId, previousSessionId: previous.sessionId }, { window: hostWindow, document: hostWindow && hostWindow.document });
				}
				publish();
			}
			function resume() {
				if (!started || observing || waitingInitialVisible) return;
				observing = true;
				stopSessions = sessions.list.subscribe(select);
				stopTransition = transition.subscribe(function () { records.forEach(syncView); });
				select();
			}
			function suspend() {
				observing = false;
				if (stopSessions) stopSessions();
				if (stopTransition) stopTransition();
				stopSessions = stopTransition = null;
				current = null;
				retention.select("");
				hostWindow.__dshTavernSelectedSessionId = "";
				retention.clear();
				records.forEach(release);
				syncVirtualDom(null);
				publish();
			}
			function triggerButton(sessionId, scriptId, name) {
				const requested = String(sessionId || "");
				const ownerId = requested ? ownerOfSession(requested) : "";
				const target = requested ? (records.get(requested) || (ownerId ? records.get(ownerId) : null)) : current;
				if (!target) return Promise.reject(new Error((globalThis.__dshTavernT?.("common.d62b4a33") ?? "人物卡脚本尚未运行")));
				return target.execution.triggerButton(scriptId, name);
			}
			async function parseMvuMessage(sessionId, message, baseline, lifecycleRevision) {
				const target = current;
				if (target?.sessionId !== sessionId || tavernMainSessionId(sessions) !== sessionId) throw new Error((globalThis.__dshTavernT?.("common.66c9ac5c") ?? "会话已变化，请重新读取变量"));
				const parsed = await target.execution.parseMvuMessage(message, baseline, lifecycleRevision);
				if (current !== target || tavernMainSessionId(sessions) !== sessionId) throw new Error((globalThis.__dshTavernT?.("common.66c9ac5c") ?? "会话已变化，请重新读取变量"));
				return parsed;
			}
			return Object.freeze({
				start: function () {
					if (started) return;
					started = true;
					parseTavernMessageMvu = parseMvuMessage;
					hostWindow.__dshTavernTriggerScriptButton = triggerButton;
					hostWindow.addEventListener("pagehide", suspend);
					hostWindow.addEventListener("pageshow", resume);
					// A desktop tab restored in the background stays dormant until
					// it is shown for the first time, avoiding cold-start getSession bursts.
					const doc = !hostWindow.__dshTavernHeadless && hostWindow.document;
					if (doc && doc.visibilityState === "hidden" && typeof doc.addEventListener === "function") {
						waitingInitialVisible = true;
						const onVisible = function () {
							if (doc.visibilityState === "hidden") return;
							waitingInitialVisible = false;
							if (stopInitialVisible) stopInitialVisible();
							stopInitialVisible = null;
							resume();
						};
						doc.addEventListener("visibilitychange", onVisible);
						stopInitialVisible = function () { if (typeof doc.removeEventListener === "function") doc.removeEventListener("visibilitychange", onVisible); };
					} else {
						resume();
					}
				},
				dispose: function () {
					started = false;
					waitingInitialVisible = false;
					if (stopInitialVisible) stopInitialVisible();
					stopInitialVisible = null;
					if (parseTavernMessageMvu === parseMvuMessage) parseTavernMessageMvu = undefined;
					if (hostWindow.__dshTavernTriggerScriptButton === triggerButton) delete hostWindow.__dshTavernTriggerScriptButton;
					hostWindow.removeEventListener("pagehide", suspend);
					hostWindow.removeEventListener("pageshow", resume);
					suspend();
				},
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
				getSnapshot: function () { return snapshot; },
				retryMvuLoad: function () { return Boolean(current && current.execution.retryMvuLoad()); },
				triggerButton: triggerButton
			});
		}

		const EMPTY_SCRIPT_OWNER_SNAPSHOT = Object.freeze({ sessionId: null, buttons: [], loadState: null });
		const EMPTY_ST_EXTENSION_ITEMS = Object.freeze([]);
		const EMPTY_SCRIPT_OWNER_SUBSCRIBE = function () { return function () {}; };
		const EMPTY_SCRIPT_OWNER_GET_SNAPSHOT = function () { return EMPTY_SCRIPT_OWNER_SNAPSHOT; };
		const EMPTY_ST_EXTENSION_GET_SNAPSHOT = function () { return EMPTY_ST_EXTENSION_ITEMS; };
		const activeScriptOwnerListeners = new Set();
		let activeScriptOwner = null;
		function setActiveTavernScriptOwner(owner) {
			const next = owner || null;
			if (activeScriptOwner === next) return;
			activeScriptOwner = next;
			activeScriptOwnerListeners.forEach(function (listener) { listener(); });
		}
		function clearActiveTavernScriptOwner(owner) {
			if (owner && activeScriptOwner !== owner) return;
			setActiveTavernScriptOwner(null);
		}
		function useActiveTavernScriptOwner() {
			return React.useSyncExternalStore(
				function (listener) {
					activeScriptOwnerListeners.add(listener);
					return function () { activeScriptOwnerListeners.delete(listener); };
				},
				function () { return activeScriptOwner; },
				function () { return activeScriptOwner; }
			);
		}

		function TavernScriptButtonMenu({ owner, sessionId }) {
			const sharedOwner = useActiveTavernScriptOwner();
			const activeOwner = owner || sharedOwner;
			const { sessionId: activeSessionId, buttons } = React.useSyncExternalStore(
				activeOwner ? activeOwner.subscribe : EMPTY_SCRIPT_OWNER_SUBSCRIBE,
				activeOwner ? activeOwner.getSnapshot : EMPTY_SCRIPT_OWNER_GET_SNAPSHOT,
				activeOwner ? activeOwner.getSnapshot : EMPTY_SCRIPT_OWNER_GET_SNAPSHOT
			);
			const extensionItems = React.useSyncExternalStore(
				typeof subscribeStExtensionsMenuItems === "function" ? subscribeStExtensionsMenuItems : EMPTY_SCRIPT_OWNER_SUBSCRIBE,
				typeof getStExtensionsMenuItems === "function" ? getStExtensionsMenuItems : EMPTY_ST_EXTENSION_GET_SNAPSHOT,
				typeof getStExtensionsMenuItems === "function" ? getStExtensionsMenuItems : EMPTY_ST_EXTENSION_GET_SNAPSHOT
			);
			const trigger = React.useRef(null);
			const activeButtons = activeOwner && sessionId === activeSessionId ? buttons : [];
			const activeExtensions = activeOwner && sessionId === activeSessionId ? extensionItems : [];
			if (!activeButtons.length && !activeExtensions.length) return null;
			const h = React.createElement, label = (globalThis.__dshTavernT?.("common.7ff7a3c9") ?? "脚本按钮");
			const scriptIcon = h("svg", {
				className: "dsh-tavern-choice-icon",
				width: 14, height: 14, viewBox: "0 0 16 16", fill: "none",
				stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round",
				"aria-hidden": "true"
			},
				h("path", { d: "M3 4.5L6.5 8L3 11.5" }),
				h("path", { d: "M8.25 11.5H13" }));
			const chevronIcon = h("svg", {
				className: "dsh-tavern-choice-chevron",
				width: 12, height: 12, viewBox: "0 0 16 16", fill: "none",
				stroke: "currentColor", strokeWidth: 1.75, strokeLinecap: "round", strokeLinejoin: "round",
				"aria-hidden": "true"
			}, h("path", { d: "M4 6.25L8 10.25l4-4" }));
			return h("div", { className: "dsh-tavern-script-buttons", ref: trigger }, h(packUi.Popover, {
				label, className: "dsh-tavern-script-menu", stopClicks: true, float: true,
				trigger: ({ open, toggle }) => h("button", {
					type: "button",
					className: "dsh-tavern-choice-trigger",
					"data-fork-action": "script-buttons",
					"aria-haspopup": "menu",
					"aria-expanded": open,
					onClick: toggle
				}, scriptIcon, h("span", null, label), chevronIcon),
				content: close => [
					...activeButtons.map(({ scriptId, name }) => h(packUi.MenuItem, {
						key: "btn:" + JSON.stringify([scriptId, name]), onClick: () => {
							close();
							trigger.current?.querySelector("button")?.focus({ preventScroll: true });
							activeOwner.triggerButton(sessionId, scriptId, name).catch(error => tavernErrorHub.report(name, error));
						}
					}, name)),
					...activeExtensions.map(item => h(packUi.MenuItem, {
						key: "ext:" + item.key, disabled: item.disabled, onClick: () => {
							close();
							trigger.current?.querySelector("button")?.focus({ preventScroll: true });
							try { item.click(); } catch (error) { tavernErrorHub.report(item.label, error); }
						}
					}, item.icon ? h("i", { className: item.icon, "aria-hidden": "true", style: { marginRight: "6px" } })
						: (item.iconSrc ? h("img", { src: item.iconSrc, alt: "", "aria-hidden": "true", style: { width: "14px", height: "14px", marginRight: "6px", objectFit: "contain" } }) : null),
						item.label))
				]
			}));
		}

		function TavernScriptRuntime(props) {
			const owner = props.owner;
			const state = React.useSyncExternalStore(owner.subscribe, owner.getSnapshot, owner.getSnapshot);
			if (!state.sessionId || !state.loadState) return null;
			return React.createElement(TavernMvuLoadRecovery, { state: state.loadState, retry: owner.retryMvuLoad });
		}

		function TavernMvuLoadRecovery(props) {
			const state = props.state;
			if (!state || state.phase === "ready") return null;
			const companionFailed = state.phase === "companion-failed" || state.phase === "companion-timeout";
			const failed = state.phase === "failed" || state.phase === "error" || companionFailed;
			let message;
			if (companionFailed) message = (state.phase === "companion-timeout" ? (globalThis.__dshTavernT?.("scriptExecution.688f89e2") ?? "配套脚本初始化超时") : (globalThis.__dshTavernT?.("scriptExecution.99781be5") ?? "配套脚本初始化失败")) + (globalThis.__dshTavernT?.("scriptExecution.b1cf6091") ?? "，变量结算已暂停。可以重新加载人物卡脚本后继续。");
			else if (state.phase === "failed") message = (globalThis.__dshTavernT?.("scriptExecution.dd9db119") ?? "MVU 下载失败，已自动重试两次。变量结算已暂停，重新加载成功后会自动继续。");
			else if (state.phase === "error") message = (globalThis.__dshTavernT?.("scriptExecution.e347618c") ?? "MVU 初始化失败，请刷新页面或重启酒馆。为避免重复修改变量，不自动重跑初始化。");
			else if (state.phase === "evaluating") message = (globalThis.__dshTavernT?.("scriptExecution.f674d6eb") ?? "正在初始化 MVU…");
			else message = (globalThis.__dshTavernT?.("scriptExecution.8e75d876") ?? "正在加载 MVU…") + (state.attempt > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptExecution.6737f52a", { p0: state.attempt - 1 }) : ("（自动重试 " + (state.attempt - 1) + "/2）")) : "");
			return React.createElement("div", { role: failed ? "alert" : "status", style: { padding: "8px 12px", fontSize: "13px", maxWidth: "min(420px, 80vw)" } },
				React.createElement("div", null, message),
				failed && state.error ? React.createElement("div", { style: { color: "var(--fork-ink-2, inherit)", overflowWrap: "anywhere" } }, state.error) : null,
				state.canRetry ? React.createElement("button", { type: "button", className: "dsh-tavern-btn", onClick: props.retry }, companionFailed ? (globalThis.__dshTavernT?.("scriptExecution.894fc623") ?? "重新加载人物卡脚本") : (globalThis.__dshTavernT?.("scriptExecution.ad42b58a") ?? "重新加载 MVU")) : null);
		}
