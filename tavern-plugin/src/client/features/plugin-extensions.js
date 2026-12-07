		// Browser half of the public plugin API (docs/plugin-api.md): the `tavernUi`
		// service, plugin media under assistant text, markers and plugin buttons.
		// Only additive changes: published plugins depend on these names.
		// @include-domain plugin-text-segments.js

		function tavernPluginAssetUrl(owner, file) {
			if (typeof file !== "string" || !file || file.split("/").some(part => !part || part === "." || part === ".." || part.startsWith("."))) {
				throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.42915789") ?? "assetUrl 需要 assets/ 下的相对路径，例如 'map/forest.png'"));
			}
			return "/api/dsh-tavern/plugin-assets/" + owner.split("/").map(encodeURIComponent).join("/") + "/" + file.split("/").map(encodeURIComponent).join("/");
		}

		function createTavernUiExtensions() {
			const mediaRenderers = new Map(), panels = new Map(), gameModeViews = new Map(), modeLaunchers = new Map();
			const markers = [], messageActions = [], composerActions = [], startGroups = [], cardListViews = [];
			const statusSections = [], turnViews = [], illustrators = [], replyPresenters = [], composerSlots = [];
			const composerTools = [], headerTools = [], scriptReaderExtensions = [];
			const MAX_IDLE_REPLY_STATES = 16, WORK_STATUS_SUCCESS_MS = 4000;
			const LEASE_DEFAULT_TTL_MS = 30 * 1000, LEASE_MIN_TTL_MS = 1000, LEASE_MAX_TTL_MS = 10 * 60 * 1000;
			const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
			const KIND_RE = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,63}$/;
			const replyStates = new Map(), replySubscribers = new Map(), replyPresenterFailures = new Map();
			const replyPresenterDisabled = new Set(), stageViewWarnedOwners = new Set();
			const workStatusRecords = new Map(), leases = new Map(), leaseWatchers = new Map(), listeners = new Set();
			let host = null, panelOpener = null, candidateRunner = null, version = 0;

			const changed = () => { version += 1; Array.from(listeners).forEach(listener => listener()); };
			function ownerOf(service) {
				const ctx = service?.ctx;
				const fiber = ctx && (ctx[Symbol.for("cordis.shadow")] ? Object.getPrototypeOf(ctx) : ctx).fiber;
				return String(fiber?.name || (globalThis.__dshTavernT?.("common.76fcd732") ?? "插件"));
			}
			const owned = (service, register, label) => service?.ctx && typeof service.ctx.effect === "function" ? service.ctx.effect(register, label) : register();
			const reportOwner = (owner, error, label) => {
				try { tavernErrorHub.report(label || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {}
			};
			const subscribeSignal = (sessionId, topic, cb) => {
				try { if (tavernSessionSignals && typeof tavernSessionSignals.subscribe === "function") return tavernSessionSignals.subscribe(sessionId, topic, cb); } catch (_) {}
				return () => {};
			};
			function addTo(list, entry) {
				list.push(entry); changed();
				return () => { const index = list.indexOf(entry); if (index >= 0) { list.splice(index, 1); changed(); } };
			}
			function registerKeyed(serviceCtx, list, entry, dupMsg, label, onDispose) {
				return owned(serviceCtx, () => {
					if (list.some(item => item.key === entry.key)) throw new Error(dupMsg);
					const dispose = addTo(list, entry);
					return onDispose ? () => { dispose(); onDispose(); } : dispose;
				}, label);
			}
			const checkId = (input, msg) => { if (!input || typeof input.id !== "string" || !ID_RE.test(input.id)) throw new TypeError(msg); };
			const checkFn = (fn, msg) => { if (typeof fn !== "function") throw new TypeError(msg); };
			const checkStr = (val, msg) => { if (typeof val !== "string" || !val) throw new TypeError(msg); };
			const checkLabel = (val, max, msg) => { if (typeof val !== "string" || !val.trim() || val.trim().length > max) throw new TypeError(msg); };
			function watchPolled(serviceCtx, effectLabel, { owner, listener, fetch, subscribe, deferMicrotask, skipNull }) {
				return owned(serviceCtx, () => {
					let disposed = false, queued = false, generation = 0, last = deferMicrotask ? "" : undefined;
					function refresh() {
						if (disposed || (deferMicrotask && queued)) return;
						if (deferMicrotask) queued = true;
						const request = ++generation;
						const run = deferMicrotask ? Promise.resolve().then(() => { queued = false; return disposed ? null : fetch(); }) : fetch();
						run.then(value => {
							const text = JSON.stringify(value);
							if (disposed || request !== generation || (skipNull && !value) || text === last) return;
							last = text;
							try { listener(value); } catch (error) { reportOwner(owner, error); }
						}, () => {});
					}
					const stop = subscribe(refresh);
					return () => { disposed = true; stop(); };
				}, effectLabel);
			}
			function action(input, kind) {
				if (!input || typeof input.label !== "string" || !input.label.trim()) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.51275439", { p0: kind }) : (kind + " 需要 label")));
				checkFn(input.run, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.f7501e2e", { p0: kind }) : (kind + " 需要 run 函数")));
				if (input.when !== undefined && typeof input.when !== "function") throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.2f750992", { p0: kind }) : (kind + " 的 when 必须是函数")));
				return { id: String(input.id || input.label), label: input.label.trim(), when: input.when, run: input.run };
			}
			function modesOf(value, label) {
				const modes = value === undefined ? ["card"] : value;
				if (!Array.isArray(modes) || modes.length === 0 || modes.length > 8) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.af9f829e", { p0: label }) : (label + " 的 modes 需要 1–8 个模式名")));
				if (!modes.every(mode => typeof mode === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(mode))) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.29b06d34", { p0: label }) : (label + " 的 modes 只能用小写字母、数字和连字符")));
				return Array.from(new Set(modes));
			}
			function replyStateOf(sessionId, value) {
				const input = value !== null && typeof value === "object" ? value : {};
				const turn = Math.max(0, Number(input.turn) || 0);
				const save = input.cardSave !== null && typeof input.cardSave === "object" ? {
					turn: Math.max(0, Number(input.cardSave.turn) || 0),
					path: String(input.cardSave.path || ""),
					createsCard: input.cardSave.createsCard === true,
					changed: input.cardSave.changed === true
				} : null;
				const savedHere = save !== null && save.path !== "" && turn > 0 && save.turn === turn;
				return {
					sessionId: String(sessionId || ""), mode: typeof input.mode === "string" ? input.mode : "", turn,
					text: typeof input.text === "string" ? input.text : "",
					streaming: input.streaming === true, busy: input.busy === true,
					tool: typeof input.tool === "string" && input.tool !== "" ? input.tool : null,
					cardSave: save, cardSaved: savedHere && save.createsCard ? save.path : null,
					changed: savedHere && (save.changed || save.createsCard)
				};
			}
			function composerFor(input, label) {
				if (!input || typeof input.gameId !== "string" || !input.gameId) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.3d9eea2b", { p0: label }) : (label + " 需要 gameId")));
				if (typeof input.text !== "string") throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.eb1ad01b", { p0: label }) : (label + " 需要 text 字符串")));
				const scope = host?.sessions?.scope(input.gameId);
				const conversation = typeof host?.get === "function" && host.get("conversation");
				if (!scope || !conversation) throw new Error((globalThis.__dshTavernT?.("pluginExtensions.13e5ca42") ?? "这一局没有在当前页面打开，无法使用输入框"));
				return { input: conversation.input.for(scope), text: input.text };
			}
			const replySnapshot = sessionId => replyStates.get(String(sessionId || ""))?.state || replyStateOf(sessionId, null);
			function publishReply(value) {
				const sessionId = String(value?.sessionId || "");
				if (sessionId === "") return;
				const state = replyStateOf(sessionId, value), text = JSON.stringify(state);
				if (replyStates.get(sessionId)?.text === text) return;
				replyStates.delete(sessionId);
				replyStates.set(sessionId, { state, text });
				if (replyStates.size > MAX_IDLE_REPLY_STATES) {
					const idleIds = Array.from(replyStates.keys()).filter(id => !replySubscribers.has(id) && !workStatusRecords.has(id));
					let excess = idleIds.length - MAX_IDLE_REPLY_STATES;
					for (const id of idleIds) {
						if (excess <= 0) break;
						if (id !== sessionId) { replyStates.delete(id); excess -= 1; }
					}
				}
				const record = workStatusRecords.get(sessionId);
				if (record) refreshWorkStatus(record, { settle: true, notify: true });
				const entries = replySubscribers.get(sessionId);
				if (entries) for (const entry of Array.from(entries)) if (tavernPluginAllowed(entry.owner, sessionId)) entry.listener(state);
			}
			function presentReply(input) {
				const sessionId = String(input?.sessionId || ""), mode = String(input?.mode || "");
				if (sessionId === "" || mode === "") return null;
				const message = { sessionId, turn: Math.max(0, Number(input.turn) || 0), text: String(input.text || ""), changed: input.changed === true, streaming: input.streaming === true };
				for (const presenter of replyPresenters) {
					if (!presenter.modes.includes(mode) || !tavernPluginAllowed(presenter.owner, sessionId)) continue;
					const failureKey = presenter.owner + ":" + sessionId;
					if (replyPresenterDisabled.has(failureKey)) continue;
					let result;
					try { result = presenter.present(message); }
					catch (error) {
						const count = (replyPresenterFailures.get(failureKey) || 0) + 1;
						replyPresenterFailures.set(failureKey, count);
						if (count >= 3) replyPresenterDisabled.add(failureKey);
						reportOwner(presenter.owner, error);
						continue;
					}
					const summary = typeof result?.fold?.summary === "string" ? result.fold.summary.replace(/\s+/g, " ").trim() : "";
					if (summary !== "") return { owner: presenter.owner, key: presenter.key, fold: { summary: summary.slice(0, 60) } };
				}
				return null;
			}

			// ---- work status (apiVersion 7) ----
			function workStatusInput(sessionId) {
				let snapshot = null, row = null;
				try { if (typeof liveTavernView !== "undefined" && typeof liveTavernView?.getSnapshot === "function") snapshot = liveTavernView.getSnapshot(sessionId); } catch (_) {}
				try { if (typeof host?.sessions?.list?.getSnapshot === "function") row = (host.sessions.list.getSnapshot().byId || {})[sessionId] || null; } catch (_) {}
				const view = snapshot?.view || null, reply = replyStates.get(String(sessionId || ""));
				return {
					phase: String(snapshot?.phase || "idle"), viewError: String(snapshot?.error || ""),
					activity: view?.activity && typeof view.activity === "object" ? view.activity : null,
					settleStatus: String(view?.settleStatus || ""), settleError: String(view?.settleError || ""),
					turn: Math.max(0, Number(view?.latestAssistantTurn) || Number(reply?.state?.turn) || 0),
					reply: reply ? reply.state : null, running: row?.running === true
				};
			}
			const workStatusBusy = input => input.running || input.activity?.busy === true || input.settleStatus === "running" || input.reply?.busy === true;
			function projectWorkStatus(sessionId, input, record) {
				const now = Date.now(), { activity, reply } = input;
				const tool = typeof reply?.tool === "string" && reply.tool ? reply.tool : null;
				const busy = workStatusBusy(input);
				let state = "idle", reason = "idle", error = "";
				if (input.viewError) { state = "error"; reason = "load"; error = input.viewError; }
				else if (input.settleStatus === "error") { state = "error"; reason = "settlement"; error = input.settleError || (globalThis.__dshTavernT?.("common.706c1722") ?? "后台结算失败"); }
				else if (busy) {
					if (tool === "ask_user_question") { state = "waiting"; reason = "question"; }
					else if (tool) { state = "working"; reason = "tool"; }
					else if (input.settleStatus === "running" || activity?.role === "settlement") { state = "working"; reason = "settlement"; }
					else { state = "thinking"; reason = reply?.streaming ? "streaming" : "busy"; }
				} else if (record && record.successUntil > now) { state = "success"; reason = "settled"; }
				return { sessionId: String(sessionId || ""), state, reason, busy, turn: input.turn, tool, phase: input.phase, role: typeof activity?.role === "string" ? activity.role : null, error, updatedAt: now };
			}
			const workStatusSame = (l, r) => !!l && !!r && l.state === r.state && l.reason === r.reason && l.busy === r.busy && l.turn === r.turn && l.tool === r.tool && l.phase === r.phase && l.role === r.role && l.error === r.error;
			function notifyWorkStatus(record) {
				for (const entry of Array.from(record.listeners)) {
					if (!tavernPluginAllowed(entry.owner, record.sessionId)) continue;
					try { entry.listener(record.state); }
					catch (error) { reportOwner(entry.owner, error, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8af9cca7", { p0: entry.owner }) : ("插件 " + entry.owner + " 的工作状态回调"))); }
				}
			}
			function refreshWorkStatus(record, options) {
				const input = workStatusInput(record.sessionId), busy = workStatusBusy(input), now = Date.now();
				if (options?.settle && record.busy && !busy && input.turn > 0 && input.settleStatus !== "error") {
					record.successUntil = now + WORK_STATUS_SUCCESS_MS;
					if (record.timer !== null) clearTimeout(record.timer);
					record.timer = setTimeout(() => { record.timer = null; record.successUntil = 0; refreshWorkStatus(record, { notify: true }); }, WORK_STATUS_SUCCESS_MS);
				}
				if (busy && record.timer !== null) { clearTimeout(record.timer); record.timer = null; record.successUntil = 0; }
				const next = projectWorkStatus(record.sessionId, input, record);
				record.busy = busy;
				const diff = !workStatusSame(record.state, next);
				record.state = next;
				if (diff && options?.notify) notifyWorkStatus(record);
				return next;
			}
			function ensureWorkStatusRecord(sessionId) {
				const id = String(sessionId || "");
				let record = workStatusRecords.get(id);
				if (record) return record;
				record = { sessionId: id, state: null, busy: false, successUntil: 0, timer: null, listeners: new Set(), stopView: null, stopList: null };
				workStatusRecords.set(id, record);
				const onUpdate = () => refreshWorkStatus(record, { settle: true, notify: true });
				try {
					if (typeof liveTavernView !== "undefined" && typeof liveTavernView?.subscribe === "function") {
						const stop = liveTavernView.subscribe(id, onUpdate, [["activity"], ["settleStatus"], ["settleError"], ["latestAssistantTurn"], ["settlementTurn"]], { deferLoad: true });
						record.stopView = typeof stop === "function" ? stop : null;
					}
				} catch (_) {}
				try {
					if (typeof host?.sessions?.list?.subscribe === "function") {
						const stop = host.sessions.list.subscribe(onUpdate);
						record.stopList = typeof stop === "function" ? stop : null;
					}
				} catch (_) {}
				refreshWorkStatus(record, {});
				return record;
			}
			function dropWorkStatusRecord(record) {
				if (record.stopView) { try { record.stopView(); } catch (_) {} record.stopView = null; }
				if (record.stopList) { try { record.stopList(); } catch (_) {} record.stopList = null; }
				if (record.timer !== null) { clearTimeout(record.timer); record.timer = null; }
				workStatusRecords.delete(record.sessionId);
			}

			// ---- cooperative leases (apiVersion 7) ----
			const leaseKey = (sessionId, scope) => String(sessionId) + "\u0000" + String(scope);
			const normalizeLeaseScope = value => { const s = typeof value === "string" ? value.trim() : ""; return /^[a-z][a-z0-9._-]{0,31}$/.test(s) ? s : ""; };
			const normalizeLeaseTtl = value => value === undefined || value === null ? LEASE_DEFAULT_TTL_MS
				: typeof value === "number" && Number.isInteger(value) && value >= LEASE_MIN_TTL_MS && value <= LEASE_MAX_TTL_MS ? value : null;
			const leaseSnapshotOf = r => r ? { leaseId: r.leaseId, sessionId: r.sessionId, scope: r.scope, holder: r.owner, reason: r.reason, expiresAt: r.expiresAt } : null;
			const leaseWatcherSet = key => { let set = leaseWatchers.get(key); if (!set) { set = new Set(); leaseWatchers.set(key, set); } return set; };
			function notifyLease(key, snapshot, cause) {
				const set = leaseWatchers.get(key);
				if (!set) return;
				for (const entry of Array.from(set)) {
					if (!tavernPluginAllowed(entry.owner, entry.sessionId)) continue;
					try { entry.listener(snapshot ? { ...snapshot } : null, cause); }
					catch (error) { reportOwner(entry.owner, error, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.432528c1", { p0: entry.owner }) : ("插件 " + entry.owner + " 的占用锁回调"))); }
				}
			}
			function purgeLease(key) {
				const record = leases.get(key);
				if (!record || record.expiresAt > Date.now()) return record || null;
				leases.delete(key);
				if (record.timer !== null) { clearTimeout(record.timer); record.timer = null; }
				notifyLease(key, null, "expired");
				return null;
			}
			function armLeaseTimer(key, record, ttl) {
				if (record.timer !== null) clearTimeout(record.timer);
				record.timer = setTimeout(() => { if (leases.get(key)?.leaseId === record.leaseId) purgeLease(key); }, ttl);
			}
			function readLease(sessionId, scope) {
				const normalized = normalizeLeaseScope(scope);
				return typeof sessionId === "string" && sessionId && normalized ? leaseSnapshotOf(purgeLease(leaseKey(sessionId, normalized))) : null;
			}
			function renewLease(handle, ttlMs) {
				const ttl = normalizeLeaseTtl(ttlMs);
				if (ttl === null) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.2cad9e6e", { p0: LEASE_MIN_TTL_MS, p1: LEASE_MAX_TTL_MS }) : ("renew 的 ttlMs 必须是 " + LEASE_MIN_TTL_MS + "–" + LEASE_MAX_TTL_MS + " 的整数")));
				const key = leaseKey(handle.sessionId, handle.scope), record = leases.get(key);
				if (!record || record.leaseId !== handle.leaseId || record.expiresAt <= Date.now()) {
					throw Object.assign(new Error((globalThis.__dshTavernT?.("pluginExtensions.10986998") ?? "占用已失效：请重新 acquireLease")), { code: "TAVERN_PLUGIN_LEASE_LOST", sessionId: handle.sessionId, scope: handle.scope });
				}
				record.expiresAt = Date.now() + ttl;
				armLeaseTimer(key, record, ttl);
				handle.expiresAt = record.expiresAt;
				notifyLease(key, leaseSnapshotOf(record), "renewed");
				return record.expiresAt;
			}
			function releaseLease(handle) {
				const key = leaseKey(handle.sessionId, handle.scope), record = leases.get(key);
				if (!record || record.leaseId !== handle.leaseId) return false;
				leases.delete(key);
				if (record.timer !== null) { clearTimeout(record.timer); record.timer = null; }
				notifyLease(key, null, "released");
				return true;
			}
			function acquireLease(service, input) {
				if (!input || typeof input.sessionId !== "string" || !input.sessionId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.99eb2353") ?? "acquireLease 需要 sessionId"));
				const scope = normalizeLeaseScope(input.scope);
				if (!scope) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.7d07b82a") ?? "acquireLease 的 scope 只能用小写字母、数字、点、下划线和连字符，并以字母开头"));
				const ttl = normalizeLeaseTtl(input.ttlMs);
				if (ttl === null) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.6b60db8d", { p0: LEASE_MIN_TTL_MS, p1: LEASE_MAX_TTL_MS }) : ("acquireLease 的 ttlMs 必须是 " + LEASE_MIN_TTL_MS + "–" + LEASE_MAX_TTL_MS + " 的整数")));
				const owner = ownerOf(service), sessionId = input.sessionId, key = leaseKey(sessionId, scope);
				const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 120) : "";
				const existing = purgeLease(key);
				if (existing && existing.owner !== owner) {
					throw Object.assign(new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.9924d62b", { p0: scope, p1: existing.owner }) : ("这一局已有插件占用 " + scope + "：" + existing.owner))),
						{ code: "TAVERN_PLUGIN_LEASED", sessionId, scope, holder: existing.owner, expiresAt: existing.expiresAt });
				}
				const now = Date.now();
				const record = existing || { leaseId: "lease-" + now.toString(36) + "-" + Math.random().toString(36).slice(2, 8), sessionId, scope, owner, reason: "", expiresAt: 0, timer: null };
				record.reason = reason; record.expiresAt = now + ttl;
				armLeaseTimer(key, record, ttl);
				leases.set(key, record);
				const handle = {
					leaseId: record.leaseId, sessionId, scope, holder: owner, reason, expiresAt: record.expiresAt,
					renew: nextTtl => renewLease(handle, nextTtl), release: () => releaseLease(handle), active: () => readLease(sessionId, scope)
				};
				notifyLease(key, leaseSnapshotOf(record), existing ? "renewed" : "acquired");
				owned(service, () => () => releaseLease(handle), "tavernUi.acquireLease()");
				return handle;
			}

			const service = {
				ctx: undefined,
				apiVersion: 11,
				get components() { return Object.freeze({ Slider, Segmented, Switch, SearchBox, Icon, Spinner, EmptyState }); },
				registerHeaderTool(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.d82db85c") ?? "registerHeaderTool 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.86587fe8") ?? "registerHeaderTool 需要 render 函数"));
					const owner = ownerOf(this);
					return registerKeyed(this, headerTools, { key: owner + ":" + input.id, owner, render: input.render },
						(globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.6afd62af", { p0: input.id }) : ("顶栏工具 " + input.id + " 已注册")), "tavernUi.registerHeaderTool()");
				},
				readingUnits(gameId) { return tavernReading.units(gameId); },
				readingVoices() { return tavernReading.voices(); },
				prepareReading(gameId, key, options) { return tavernReading.prepare(gameId, key, options); },
				playReading(gameId, key, options) { return tavernReading.play(gameId, key, options); },
				pauseReading() { return tavernReading.pause(); },
				resumeReading() { return tavernReading.resume(); },
				stopReading() { tavernReading.stop(); },
				tuneReading(options) { tavernReading.tune(options); },
				holdVoice() { return owned(this, () => voiceChannel.hold(), "tavernUi.holdVoice()"); },
				registerMediaRenderer(kind, render) {
					if (typeof kind !== "string" || !KIND_RE.test(kind)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.586645c0") ?? "只能为插件自定义的 <插件名>/<类型> 注册显示方式"));
					checkFn(render, (globalThis.__dshTavernT?.("pluginExtensions.7a5a3bb1") ?? "registerMediaRenderer 需要 render 函数"));
					const entry = { owner: ownerOf(this), render };
					return owned(this, () => {
						mediaRenderers.set(kind, entry); changed();
						return () => { if (mediaRenderers.get(kind) === entry) { mediaRenderers.delete(kind); changed(); } };
					}, "tavernUi.registerMediaRenderer()");
				},
				registerTextMarker(input) {
					if (!input || !(input.pattern instanceof RegExp)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.a58209a4") ?? "registerTextMarker 需要正则 pattern"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.f20bbe54") ?? "registerTextMarker 需要 render 函数"));
					const entry = { owner: ownerOf(this), pattern: input.pattern, render: input.render };
					return owned(this, () => addTo(markers, entry), "tavernUi.registerTextMarker()");
				},
				registerMessageAction(input) {
					const entry = { owner: ownerOf(this), ...action(input, "registerMessageAction") };
					return owned(this, () => addTo(messageActions, entry), "tavernUi.registerMessageAction()");
				},
				registerComposerAction(input) {
					const entry = { owner: ownerOf(this), ...action(input, "registerComposerAction") };
					return owned(this, () => addTo(composerActions, entry), "tavernUi.registerComposerAction()");
				},
				registerGameModeView(input) {
					if (!input || !/^[a-z][a-z0-9._-]{0,63}$/.test(input.name) || typeof input.render !== "function") throw new Error((globalThis.__dshTavernT?.("pluginExtensions.5950da22") ?? "玩法界面需要 name 和 render"));
					const stage = input.presentation === "stage" ? input.stage : null;
					if (input.presentation === "stage" && (!stage || typeof stage.scene !== "function" || (stage.hud !== undefined && typeof stage.hud !== "function"))) throw new Error((globalThis.__dshTavernT?.("pluginExtensions.0e67edba") ?? "舞台玩法界面需要 stage.scene 函数（stage.hud 可选，须为函数）"));
					const owner = ownerOf(this), key = owner + ":" + input.name;
					return owned(this, () => {
						if (gameModeViews.has(key)) throw new Error((globalThis.__dshTavernT?.("pluginExtensions.19910c0e") ?? "玩法界面已注册"));
						gameModeViews.set(key, { owner, render: input.render, page: input.presentation === "page" || !!stage, stage: stage ? { scene: stage.scene, hud: stage.hud || null } : null, lobby: typeof input.lobby === "function" ? input.lobby : null });
						changed();
						return () => { gameModeViews.delete(key); changed(); };
					}, "tavernUi.registerGameModeView()");
				},
				callHost(name, args) {
					if (typeof name !== "string" || !name) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.8e109776") ?? "callHost 需要处理函数的名字")));
					return rpc("callPluginHandler", { name, args: args === undefined ? {} : args }).then(reply => reply ? reply.result : null);
				},
				registerIllustrator(input) {
					if (!input || !Array.isArray(input.kinds) || !input.kinds.length || input.kinds.some(kind => typeof kind !== "string" || !KIND_RE.test(kind))) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.ecad825c") ?? "registerIllustrator 需要 kinds：插件自己的 <插件名>/<类型> 列表"));
					const handlers = {};
					for (const name of ["draw", "redraw", "revise", "editPrompt", "add", "cancel", "action"]) {
						if (input[name] === undefined) continue;
						checkFn(input[name], (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.87dd20af", { p0: name }) : ("registerIllustrator 的 " + name + " 必须是函数")));
						handlers[name] = input[name];
					}
					const entry = { owner: ownerOf(this), kinds: input.kinds.slice(), ...handlers };
					return owned(this, () => addTo(illustrators, entry), "tavernUi.registerIllustrator()");
				},
				listIllustrations() { return Promise.resolve([]); },
				getCurrentGameId() { return tavernMainSessionId(host?.sessions); },
				getGames(gameIds) { return rpc("gameTitles", { gameIds: Array.isArray(gameIds) ? gameIds : [] }).then(reply => reply?.games || {}); },
				getPluginDataLimits() { return rpc("pluginData", { plugin: ownerOf(this), op: "limits" }); },
				readPluginData() {
					let owner;
					try { owner = ownerOf(this); } catch (error) { return Promise.reject(error); }
					return rpc("pluginData", { plugin: owner, op: "read" }).then(reply => reply ? reply.data : null);
				},
				savePluginData(data) {
					let owner;
					try { owner = ownerOf(this); } catch (error) { return Promise.reject(error); }
					if (data === undefined) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.cba6cdd4") ?? "savePluginData 需要 data；要清除请传 null")));
					return rpc("pluginData", { plugin: owner, op: "save", data }).then(() => {});
				},
				registerPanel(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.c30cfbaf") ?? "registerPanel 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 40) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.328318da") ?? "registerPanel 需要 1–40 字的 title"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.7e4b853a") ?? "registerPanel 需要 render 函数"));
					const stage = input.stage === true, stageReader = input.stageReader === true;
					if (input.stageSize !== undefined && input.stageSize !== "window" && input.stageSize !== "full") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.36973a12") ?? "registerPanel 的 stageSize 只能是 window 或 full"));
					if (input.stageOnly !== undefined && typeof input.stageOnly !== "boolean") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.45fe7a41") ?? "registerPanel 的 stageOnly 必须是布尔值"));
					if (!stage && (input.stageOnly !== undefined || input.stageSize !== undefined)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.31d6b5e5") ?? "registerPanel 的 stageOnly 和 stageSize 需要 stage: true"));
					if (input.stageReader !== undefined && typeof input.stageReader !== "boolean") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.d0e55013") ?? "registerPanel 的 stageReader 必须是布尔值"));
					if (stageReader && (!stage || input.stageSize !== "full")) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.35dea893") ?? "registerPanel 的 stageReader 需要全屏舞台面板"));
					if (input.roundAction !== undefined && typeof input.roundAction !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.d753c1a5") ?? "registerPanel 的 roundAction 必须是函数"));
					if (!stage && input.roundAction !== undefined) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.4ed04b2c") ?? "registerPanel 的 roundAction 需要 stage: true"));
					if (input.icon !== undefined && typeof input.icon !== "function" && (typeof input.icon !== "string" || !input.icon.trim() || input.icon.length > 4096)) {
						throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.bfb7f5ac") ?? "registerPanel 的 icon 必须是函数或非空 SVG path 字符串"));
					}
					const owner = ownerOf(this), tabId = "tavern-plugin:" + owner + ":" + input.id;
					const render = input.render, title = input.title.trim(), sidebar = input.stageOnly !== true;
					const stageSize = input.stageSize ?? "window", roundAction = input.roundAction || null, customIcon = input.icon;
					function resolvePanelIcon() {
						if (typeof customIcon === "function") return size => customIcon(size || 16);
						const path = typeof customIcon === "string" ? customIcon.trim() : (typeof builtinPluginIconPath === "function" ? builtinPluginIconPath(owner, input.id) : "");
						if (path) {
							return size => {
								if (typeof tabPathIcon === "function") return tabPathIcon(path, size);
								const px = size || 16;
								return React.createElement("svg", { viewBox: "0 0 24 24", width: px, height: px, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, React.createElement("path", { d: path }));
							};
						}
						const PluginIcon = DshUi?.IconCordisPluginOutline14;
						return PluginIcon ? size => React.createElement(PluginIcon, { size: size || 16, width: size || 16, height: size || 16 }) : null;
					}
					return owned(this, () => {
						if (panels.has(tabId)) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.a9b4cff6", { p0: input.id }) : ("面板 " + input.id + " 已注册")));
						if (sidebar && typeof host?.betterSidebar?.registerTab !== "function") throw new Error((globalThis.__dshTavernT?.("pluginExtensions.22736ff5") ?? "当前界面没有侧栏，无法注册插件面板"));
						const panelIcon = resolvePanelIcon();
						const regTab = typeof registerTab === "function" ? registerTab : (svc, desc) => svc.registerTab(desc);
						const dispose = sidebar ? regTab(host.betterSidebar, {
							id: tabId, title, order: 60, single: true, keepMounted: input.keepMounted === true,
							...(panelIcon ? { icon: panelIcon } : {}),
							component: props => {
								const gameId = props.scope?.sessionId || "";
								const scopes = typeof useTavernCardPluginScopes === "function" ? useTavernCardPluginScopes() : undefined;
								if (typeof React.useSyncExternalStore === "function" && typeof React.useCallback === "function" && typeof liveTavernView !== "undefined" && typeof liveTavernView?.subscribe === "function") {
									const subscribeCard = React.useCallback(notify => gameId ? liveTavernView.subscribe(gameId, notify, [["card"]], { deferLoad: true }) : () => {}, [gameId]);
									const getCardPath = React.useCallback(() => gameId ? (liveTavernView.getSnapshot(gameId)?.view?.card?.path || "") : "", [gameId]);
									React.useSyncExternalStore(subscribeCard, getCardPath, getCardPath);
								}
								if (gameId && scopes === null) return null;
								if (gameId && !tavernPluginAllowed(owner, gameId)) return React.createElement("p", { className: "dsh-tavern-plugin-panel-empty" }, (globalThis.__dshTavernT?.("pluginExtensions.9fe7f492") ?? "这是另一张人物卡的插件面板。"));
								return React.createElement(tavernPluginBoundary(), { owner, fallback: React.createElement("p", { className: "dsh-tavern-plugin-panel-error" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.4f5758e1", { p0: owner }) : ("插件 " + owner + " 的面板出错了"))) },
									gameId ? React.createElement(render, { gameId, visible: props.visible !== false }) : React.createElement("p", { className: "dsh-tavern-plugin-panel-empty" }, (globalThis.__dshTavernT?.("pluginExtensions.fa049e77") ?? "请先打开一局游戏。")));
							}
						}) : null;
						panels.set(tabId, { owner, title, render, stage, stageSize, stageReader, roundAction });
						changed();
						return () => { if (typeof dispose === "function") dispose(); panels.delete(tabId); changed(); };
					}, "tavernUi.registerPanel()");
				},
				assetUrl(file) { return tavernPluginAssetUrl(ownerOf(this), file); },
				notifyResourceChanges(kinds) {
					if (!Array.isArray(kinds) || kinds.some(kind => kind !== "cards" && kind !== "worldbooks")) {
						throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.14812771") ?? "notifyResourceChanges 当前只支持 cards 和 worldbooks"));
					}
					notifyTavernDataChanged(kinds, "plugin:" + ownerOf(this));
				},
				getTurnState(gameId) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.6d13be2a") ?? "getTurnState 需要 gameId")));
					return rpc("pluginTurnState", {}, gameId).then(reply => reply ? reply.state : null);
				},
				watchTurnState(gameId, listener) {
					checkStr(gameId, (globalThis.__dshTavernT?.("pluginExtensions.75ac571b") ?? "watchTurnState 需要 gameId"));
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.0694e2e9") ?? "watchTurnState 需要 listener 函数"));
					return watchPolled(this, "tavernUi.watchTurnState()", {
						owner: ownerOf(this), listener, fetch: () => service.getTurnState(gameId), deferMicrotask: true, skipNull: true,
						subscribe: refresh => {
							let running;
							const list = host?.sessions?.list;
							const stopSessions = typeof list?.subscribe === "function" ? list.subscribe(() => {
								const next = list.getSnapshot().byId[gameId]?.running === true;
								if (next !== running) { running = next; refresh(); }
							}) : () => {};
							const stopView = liveTavernView.subscribe(gameId, refresh, [["latestAssistantTurn"], ["activity"], ["settlementTurn"], ["settleStatus"]], { deferLoad: true });
							return () => { stopView(); if (typeof stopSessions === "function") stopSessions(); };
						}
					});
				},
				watchReply(sessionId, listener) {
					checkStr(sessionId, (globalThis.__dshTavernT?.("pluginExtensions.44f08fb1") ?? "watchReply 需要 sessionId"));
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.66bd883d") ?? "watchReply 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, () => {
						let disposed = false;
						const entry = { owner, listener: state => { if (!disposed) try { listener(state); } catch (error) { reportOwner(owner, error); } } };
						let entries = replySubscribers.get(sessionId);
						if (!entries) { entries = new Set(); replySubscribers.set(sessionId, entries); }
						entries.add(entry);
						if (tavernPluginAllowed(owner, sessionId)) entry.listener(replySnapshot(sessionId));
						return () => {
							disposed = true;
							const current = replySubscribers.get(sessionId);
							if (current) { current.delete(entry); if (!current.size) replySubscribers.delete(sessionId); }
						};
					}, "tavernUi.watchReply()");
				},
				watchWorkStatus(sessionId, listener) {
					checkStr(sessionId, (globalThis.__dshTavernT?.("pluginExtensions.dc163730") ?? "watchWorkStatus 需要 sessionId"));
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.3c4ba15d") ?? "watchWorkStatus 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, () => {
						let disposed = false;
						const entry = { owner, listener: state => { if (!disposed) try { listener(state); } catch (error) { reportOwner(owner, error, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8af9cca7", { p0: owner }) : ("插件 " + owner + " 的工作状态回调"))); } } };
						const record = ensureWorkStatusRecord(sessionId);
						record.listeners.add(entry);
						if (tavernPluginAllowed(owner, sessionId)) entry.listener(record.state);
						return () => { disposed = true; record.listeners.delete(entry); if (!record.listeners.size) dropWorkStatusRecord(record); };
					}, "tavernUi.watchWorkStatus()");
				},
				getWorkStatus(sessionId) {
					checkStr(sessionId, (globalThis.__dshTavernT?.("pluginExtensions.a75fb01a") ?? "getWorkStatus 需要 sessionId"));
					return workStatusRecords.get(sessionId)?.state || projectWorkStatus(sessionId, workStatusInput(sessionId), null);
				},
				onPlayEvent(listener) {
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.136782d1") ?? "onPlayEvent 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, () => {
						let failures = 0;
						const stop = tavernPlayEvents.subscribe(event => {
							if (event.gameId && !tavernPluginAllowed(owner, event.gameId)) return;
							try { listener(event); }
							catch (error) {
								if (++failures >= 3) stop();
								reportOwner(owner, error, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.5d3c0e04", { p0: owner }) : ("插件 " + owner + " 的游玩事件回调")));
							}
						});
						return stop;
					}, "tavernUi.onPlayEvent()");
				},
				acquireLease(input) { return acquireLease(this, input); },
				getLease(sessionId, scope) {
					checkStr(sessionId, (globalThis.__dshTavernT?.("pluginExtensions.ebca21d7") ?? "getLease 需要 sessionId"));
					return readLease(sessionId, scope);
				},
				watchLease(sessionId, scope, listener) {
					checkStr(sessionId, (globalThis.__dshTavernT?.("pluginExtensions.b73fbad7") ?? "watchLease 需要 sessionId"));
					const normalized = normalizeLeaseScope(scope);
					if (!normalized) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.80311a8b") ?? "watchLease 的 scope 只能用小写字母、数字、点、下划线和连字符，并以字母开头"));
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.5e136ed4") ?? "watchLease 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, () => {
						const key = leaseKey(sessionId, normalized), entry = { owner, sessionId, listener };
						const current = leaseSnapshotOf(purgeLease(key));
						leaseWatcherSet(key).add(entry);
						if (tavernPluginAllowed(owner, sessionId)) {
							try { listener(current, "current"); }
							catch (error) { reportOwner(owner, error, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.432528c1", { p0: owner }) : ("插件 " + owner + " 的占用锁回调"))); }
						}
						return () => { const set = leaseWatchers.get(key); if (set) { set.delete(entry); if (!set.size) leaseWatchers.delete(key); } };
					}, "tavernUi.watchLease()");
				},
				registerReplyPresenter(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.1c8ceada") ?? "registerReplyPresenter 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkFn(input.present, (globalThis.__dshTavernT?.("pluginExtensions.b00ba092") ?? "registerReplyPresenter 需要 present 函数"));
					const owner = ownerOf(this), entry = { key: owner + ":" + input.id, owner, modes: modesOf(input.modes, "registerReplyPresenter"), present: input.present };
					return registerKeyed(this, replyPresenters, entry, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8e86a44e", { p0: input.id }) : ("回复呈现器 " + input.id + " 已注册")), "tavernUi.registerReplyPresenter()", () => {
						for (const key of Array.from(replyPresenterFailures.keys())) if (key.startsWith(owner + ":")) replyPresenterFailures.delete(key);
						for (const key of Array.from(replyPresenterDisabled)) if (key.startsWith(owner + ":")) replyPresenterDisabled.delete(key);
					});
				},
				registerComposerSlot(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.31542b01") ?? "registerComposerSlot 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.62ed5c16") ?? "registerComposerSlot 需要 render 函数"));
					const owner = ownerOf(this);
					return registerKeyed(this, composerSlots, { key: owner + ":" + input.id, owner, modes: modesOf(input.modes, "registerComposerSlot"), render: input.render },
						(globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.7bc6f12c", { p0: input.id }) : ("输入框停靠区 " + input.id + " 已注册")), "tavernUi.registerComposerSlot()");
				},
				registerComposerTool(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.dfc4c18c") ?? "registerComposerTool 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.887c6eff") ?? "registerComposerTool 需要 render 函数"));
					const owner = ownerOf(this);
					return registerKeyed(this, composerTools, { key: owner + ":" + input.id, owner, modes: modesOf(input.modes, "registerComposerTool"), render: input.render },
						(globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.4580acaf", { p0: input.id }) : ("输入栏工具 " + input.id + " 已注册")), "tavernUi.registerComposerTool()");
				},
				getStage(gameId, options) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.6e18a850") ?? "getStage 需要 gameId")));
					return rpc("castStage", { count: Number(options?.count) || 5 }, gameId).then(tavernStagePublicData);
				},
				watchStage(gameId, listener) {
					checkStr(gameId, (globalThis.__dshTavernT?.("pluginExtensions.76be5553") ?? "watchStage 需要 gameId"));
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.6439e8da") ?? "watchStage 需要 listener 函数"));
					return watchPolled(this, "tavernUi.watchStage()", {
						owner: ownerOf(this), listener, fetch: () => service.getStage(gameId), deferMicrotask: true, skipNull: true,
						subscribe: refresh => {
							const stopCast = subscribeSignal(gameId, "cast", refresh);
							const stopView = liveTavernView.subscribe(gameId, refresh, [["settlementTurn"], ["updatedAt"]]);
							refresh();
							return () => { stopView(); stopCast(); };
						}
					});
				},
				registerStageView() {
					const owner = ownerOf(this);
					if (!stageViewWarnedOwners.has(owner)) {
						stageViewWarnedOwners.add(owner);
						console.warn("dsh-tavern: 插件 " + owner + " 调用了已停用的 registerStageView：舞台改由 Tavern 按人物卡绑定的素材包绘制，这个舞台视图不会显示。请给人物卡绑定素材包并打开对话气泡，改用 Tavern 的舞台。");
					}
					return () => {};
				},
				getGameSettings(gameId) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.b7ef877c") ?? "getGameSettings 需要 gameId")));
					return rpc("pluginGameSettings", { plugin: ownerOf(this) }, gameId).then(reply => reply ? reply.values : null);
				},
				watchGameSettings(gameId, listener) {
					checkStr(gameId, (globalThis.__dshTavernT?.("pluginExtensions.4b0895ec") ?? "watchGameSettings 需要 gameId"));
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.52a7a1e3") ?? "watchGameSettings 需要 listener 函数"));
					const owner = ownerOf(this);
					return watchPolled(this, "tavernUi.watchGameSettings()", {
						owner, listener, fetch: () => rpc("pluginGameSettings", { plugin: owner }, gameId).then(reply => reply ? reply.values : null),
						subscribe: refresh => { const stop = subscribeSignal(gameId, "plugin-settings", refresh); refresh(); return stop; }
					});
				},
				watchState(gameId, name, listener) {
					checkStr(gameId, (globalThis.__dshTavernT?.("pluginExtensions.cd358270") ?? "watchState 需要 gameId"));
					if (typeof name !== "string" || !ID_RE.test(name)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.e2c726e6") ?? "watchState 的 name 只能用小写字母、数字、点、下划线和连字符"));
					checkFn(listener, (globalThis.__dshTavernT?.("pluginExtensions.cd4c7310") ?? "watchState 需要 listener 函数"));
					const owner = ownerOf(this);
					return watchPolled(this, "tavernUi.watchState()", {
						owner, listener, fetch: () => rpc("pluginState", { plugin: owner, name }, gameId).then(reply => reply ? reply.data : null),
						subscribe: refresh => { const stop = subscribeSignal(gameId, "plugin-state:" + owner + ":" + name, refresh); refresh(); return stop; }
					});
				},
				getCardPacks(gameId) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.fed988f9") ?? "getCardPacks 需要 gameId")));
					return rpc("cardPacks", {}, gameId).then(reply => reply?.packs || []);
				},
				speak(input) {
					if (!input || typeof input.gameId !== "string" || !input.gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.89e9bd2a") ?? "speak 需要 gameId")));
					if (typeof input.text !== "string" || !input.text.trim()) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.1d0f591e") ?? "speak 需要 text")));
					return tavernSpeech.speak({ sessionId: input.gameId, speaker: typeof input.speaker === "string" ? input.speaker : "", text: input.text, emotion: input.emotion, narration: input.narration === true });
				},
				stopSpeech() { tavernSpeech.stop(); },
				playMusic(input) {
					const url = typeof input === "string" ? input : typeof input?.url === "string" ? input.url : "";
					tavernMusic.play(url, typeof input === "object" && input ? { title: input.title, volume: input.volume } : null);
				},
				stopMusic() { tavernMusic.stop(); },
				setInput(input) { const c = composerFor(input, "setInput"); c.input.setDraft(c.text); },
				submitInput(input) {
					let composer;
					try { composer = composerFor(input, "submitInput"); } catch (error) { return Promise.reject(error); }
					if (!composer.text.trim()) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.4169dced") ?? "submitInput 的 text 不能为空")));
					composer.input.setDraft(composer.text);
					return Promise.resolve(composer.input.submit("queue")).then(() => ({ submitted: true }));
				},
				openOverlay(input) {
					if (!input || typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.8fd20771") ?? "openOverlay 需要 render 函数"));
					if (input.onClose !== undefined && typeof input.onClose !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.f3c2cb3a") ?? "openOverlay 的 onClose 必须是函数"));
					if (typeof document === "undefined") throw new Error((globalThis.__dshTavernT?.("pluginExtensions.68f3d24c") ?? "当前环境没有页面，无法打开插件界面"));
					const owner = ownerOf(this);
					let cleanup = () => {}, dispose = null;
					const handle = { close: () => { if (typeof dispose === "function") dispose(); else cleanup(); } };
					dispose = owned(this, () => {
						const container = document.createElement("div");
						container.className = "dsh-tavern-plugin-overlay";
						container.setAttribute("role", "dialog");
						container.setAttribute("aria-modal", "true");
						document.body.append(container);
						const unhold = holdWindowFullscreen(), root = require("react-dom/client").createRoot(container);
						let closed = false;
						const onKey = event => { if (event.key === "Escape" && input.dismissible !== false) { event.stopPropagation(); handle.close(); } };
						document.addEventListener("keydown", onKey, true);
						cleanup = () => {
							if (closed) return;
							closed = true;
							document.removeEventListener("keydown", onKey, true);
							unhold(); root.unmount(); container.remove();
							if (input.onClose) try { input.onClose(); } catch (error) { reportOwner(owner, error); }
						};
						const h = React.createElement;
						const fallback = h("div", { className: "dsh-tavern-plugin-overlay-error" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dc3bee3a", { p0: owner }) : ("插件 " + owner + " 的界面出错了")),
							h("button", { type: "button", onClick: handle.close }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")));
						const Screen = () => input.render({ gameId: String(input.gameId || ""), close: handle.close });
						root.render(h(tavernPluginBoundary(), { owner, fallback }, h(Screen)));
						return () => cleanup();
					}, "tavernUi.openOverlay()");
					return handle;
				},
				openImage(input) {
					const options = typeof input === "string" ? { src: input } : input;
					if (!options || typeof options.src !== "string" || !options.src || options.src.length > 8192) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.84baede4") ?? "openImage 需要图片地址 src"));
					if (options.alt !== undefined && typeof options.alt !== "string") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.18271627") ?? "openImage 的 alt 必须是字符串"));
					if (options.onClose !== undefined && typeof options.onClose !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.93770e06") ?? "openImage 的 onClose 必须是函数"));
					if (typeof document === "undefined") throw new Error((globalThis.__dshTavernT?.("pluginExtensions.f169879a") ?? "当前环境没有页面，无法打开大图"));
					const owner = ownerOf(this);
					let viewer = null, closed = false;
					const finish = () => { viewer?.close(); };
					const dispose = owned(this, () => {
						viewer = openImageViewer({
							src: options.src, alt: options.alt || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"),
							onClose: () => { if (!closed) { closed = true; if (options.onClose) try { options.onClose(); } catch (error) { reportOwner(owner, error); } } }
						});
						return finish;
					}, "tavernUi.openImage()");
					return { close: () => { if (typeof dispose === "function") dispose(); else finish(); } };
				},
				registerStartGroup(input) {
					checkLabel(input?.title, 20, (globalThis.__dshTavernT?.("pluginExtensions.2621f12c") ?? "registerStartGroup 需要 1–20 字的 title"));
					if (!Array.isArray(input.tabs) || !input.tabs.length || input.tabs.length > 20 || !input.tabs.every(tab => typeof tab === "string" && tab.length > 0 && tab.length <= 160)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.05f78cc9") ?? "registerStartGroup 的 tabs 需要 1–20 个侧栏页 id"));
					const owner = ownerOf(this);
					const entry = { owner, title: input.title.trim(), tabs: input.tabs.map(tab => tab.includes(":") ? tab : "tavern-plugin:" + owner + ":" + tab) };
					return owned(this, () => addTo(startGroups, entry), "tavernUi.registerStartGroup()");
				},
				registerStatusSection(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.dfe38cd4") ?? "registerStatusSection 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkLabel(input.title, 20, (globalThis.__dshTavernT?.("pluginExtensions.72bd2821") ?? "registerStatusSection 需要 1–20 字的 title"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.a6b55d76") ?? "registerStatusSection 需要 render 函数"));
					const owner = ownerOf(this);
					return registerKeyed(this, statusSections, { key: owner + ":" + input.id, owner, title: input.title.trim(), render: input.render },
						(globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.157c0b7e", { p0: input.id }) : ("状态分节 " + input.id + " 已注册")), "tavernUi.registerStatusSection()");
				},
				registerTurnView(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.1cc5d8a6") ?? "registerTurnView 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkLabel(input.label, 20, (globalThis.__dshTavernT?.("pluginExtensions.fab76e8a") ?? "registerTurnView 需要 1–20 字的 label"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.7be6dcd3") ?? "registerTurnView 需要 render 函数"));
					if (input.placement !== undefined && input.placement !== "after") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.da060459") ?? "registerTurnView 的 placement 只支持 after"));
					const owner = ownerOf(this);
					return registerKeyed(this, turnViews, { key: owner + ":" + input.id, owner, label: input.label.trim(), render: input.render, after: input.placement === "after" },
						(globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8beda7f4", { p0: input.id }) : ("正文视图 " + input.id + " 已注册")), "tavernUi.registerTurnView()");
				},
				registerCardListView(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.37faeb84") ?? "registerCardListView 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkLabel(input.label, 20, (globalThis.__dshTavernT?.("pluginExtensions.21d917e0") ?? "registerCardListView 需要 1–20 字的 label"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.9cb80cd1") ?? "registerCardListView 需要 render 函数"));
					const owner = ownerOf(this);
					return registerKeyed(this, cardListViews, { key: owner + ":" + input.id, owner, label: input.label.trim(), render: input.render },
						(globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.4c8ece9b", { p0: input.id }) : ("人物卡列表视图 " + input.id + " 已注册")), "tavernUi.registerCardListView()");
				},
				registerModeLauncher(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.09ae0280") ?? "registerModeLauncher 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkFn(input.open, (globalThis.__dshTavernT?.("pluginExtensions.373a2e0c") ?? "registerModeLauncher 需要 open 函数"));
					const owner = ownerOf(this), task = owner + "/" + input.id, entry = { owner, id: input.id, task, open: input.open };
					return owned(this, () => {
						if (modeLaunchers.has(task)) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.1285038e", { p0: input.id }) : ("模式启动器 " + input.id + " 已注册")));
						modeLaunchers.set(task, entry); changed();
						return () => { if (modeLaunchers.get(task) === entry) { modeLaunchers.delete(task); changed(); } };
					}, "tavernUi.registerModeLauncher()");
				},
				registerScriptReaderExtension(input) {
					checkId(input, (globalThis.__dshTavernT?.("pluginExtensions.16608d95") ?? "registerScriptReaderExtension 的 id 只能用小写字母、数字、点、下划线和连字符"));
					checkFn(input.render, (globalThis.__dshTavernT?.("pluginExtensions.b80685d8") ?? "registerScriptReaderExtension 需要 render 函数"));
					const owner = ownerOf(this);
					return registerKeyed(this, scriptReaderExtensions, { key: owner + ":" + input.id, owner, id: input.id, render: input.render },
						(globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.a2855858", { p0: input.id }) : ("剧本阅读器扩展 " + input.id + " 已注册")), "tavernUi.registerScriptReaderExtension()");
				},
				openPanel(panelId, gameId, meta) {
					if (typeof panelId !== "string" || !panelId.trim()) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.67be6b98") ?? "openPanel 需要 panelId")));
					if (meta !== undefined && (meta === null || typeof meta !== "object" || Array.isArray(meta))) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.a6b824bd") ?? "openPanel 的 meta 必须是对象")));
					const owner = ownerOf(this), tabId = panelId.includes(":") ? panelId.trim() : "tavern-plugin:" + owner + ":" + panelId.trim();
					const safeMeta = meta ? { ...meta } : undefined;
					if (typeof panelOpener === "function") return Promise.resolve(panelOpener(tabId, String(gameId || ""), safeMeta));
					if (typeof host?.betterSidebar?.openTab === "function") {
						try { host.betterSidebar.openTab(safeMeta ? { type: tabId, meta: safeMeta } : { type: tabId }, { sessionId: String(gameId || "") }); return Promise.resolve(true); }
						catch (err) { return Promise.reject(err); }
					}
					return Promise.resolve(false);
				},
				regenerateCandidates(gameId, guidance) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.f19f7ced") ?? "regenerateCandidates 需要 gameId")));
					if (typeof candidateRunner !== "function") return Promise.reject(new Error((globalThis.__dshTavernT?.("pluginExtensions.540f5278") ?? "当前界面暂不支持从插件触发候选项重生成")));
					return Promise.resolve(candidateRunner(gameId, typeof guidance === "string" ? guidance : ""));
				},
				forkGame(gameId, options) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.ed88df78") ?? "forkGame 需要 gameId")));
					const req = options && typeof options === "object" ? options : {};
					return Promise.resolve(tavernConversationForkRequests.request({
						sessionId: gameId, turn: Number(req.turn) || 0,
						...(typeof req.titleSuffix === "string" && req.titleSuffix ? { titleSuffix: req.titleSuffix } : {})
					})).then(targetSessionId => ({ gameId: String(targetSessionId || "") }));
				}
			};
			Object.defineProperty(service, Symbol.for("cordis.tracker"), { value: { associate: "tavernUi", property: "ctx" } });
			const hasStageScope = (scopes, owner, sessionId) => Boolean(scopes && Object.hasOwn(scopes, owner) && Array.isArray(scopes[owner]) && tavernPluginAllowed(owner, sessionId));
			return {
				service,
				attachHost: ctx => { host = ctx; },
				attachPanelOpener: fn => { panelOpener = typeof fn === "function" ? fn : null; },
				stagePanel: (sessionId, plugin, id) => {
					const panel = panels.get("tavern-plugin:" + plugin + ":" + id);
					return panel?.stage && panel.owner === plugin && hasStageScope(tavernCardPluginScopes.get(), plugin, sessionId) ? panel : null;
				},
				stageRoundActions: sessionId => {
					const scopes = tavernCardPluginScopes.get(), rows = [];
					for (const [tabId, panel] of panels) if (panel.stage && panel.roundAction && hasStageScope(scopes, panel.owner, sessionId)) {
						rows.push({ owner: panel.owner, id: tabId.slice(tabId.lastIndexOf(":") + 1), roundAction: panel.roundAction });
					}
					return rows;
				},
				attachCandidateRunner: fn => { candidateRunner = typeof fn === "function" ? fn : null; return () => { if (candidateRunner === fn) candidateRunner = null; }; },
				subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
				getSnapshot: () => version,
				mediaRenderer: kind => mediaRenderers.get(kind),
				markers: () => markers.slice(),
				messageActions: () => messageActions.slice(),
				composerActions: () => composerActions.slice(),
				cardListViews: () => cardListViews.slice(),
				statusSections: () => statusSections.slice(),
				turnViews: () => turnViews.slice(),
				illustrator: kind => { for (let i = illustrators.length - 1; i >= 0; i -= 1) if (kind === undefined ? illustrators[i].draw : illustrators[i].kinds.includes(kind)) return illustrators[i]; return null; },
				startGroups: () => startGroups.map(group => ({ title: group.title, tabs: group.tabs.slice() })),
				publishReply, replySnapshot, presentReply,
				replyPresenters: () => replyPresenters.slice(),
				composerSlotFor: mode => composerSlots.find(slot => slot.modes.includes(mode) || ((mode === "story" || mode === "script") && slot.modes.includes("play"))) || null,
				gameModeView: key => gameModeViews.get(key),
				composerSlots: () => composerSlots.slice(),
				composerTools: () => composerTools.slice(),
				headerTools: () => headerTools.slice(),
				modeLauncher: task => modeLaunchers.get(String(task || "")) || null,
				scriptReaderExtensions: () => scriptReaderExtensions.slice()
			};
		}
		const tavernUiExtensions = createTavernUiExtensions();

		// Stage leases (舞台借用): ephemeral per-session stage snapshot; memory-only.
		function createTavernStageLeases() {
			const leases = new Map(), consumers = new Map(), watchers = new Map();
			const notify = sessionId => { for (const fn of Array.from(watchers.get(sessionId) || [])) fn(leases.get(sessionId) || null); };
			return Object.freeze({
				publish(sessionId, lease) { leases.set(sessionId, Object.freeze({ owner: lease.owner, scene: lease.scene, hud: lease.hud || null, props: lease.props })); notify(sessionId); },
				release(sessionId, owner) { const lease = leases.get(sessionId); if (!lease || lease.owner !== owner) return; leases.delete(sessionId); notify(sessionId); },
				get: sessionId => leases.get(sessionId) || null,
				subscribe(sessionId, fn) {
					const set = watchers.get(sessionId) || new Set(); set.add(fn); watchers.set(sessionId, set);
					return () => { set.delete(fn); if (!set.size && watchers.get(sessionId) === set) watchers.delete(sessionId); };
				},
				attach(sessionId) {
					consumers.set(sessionId, (consumers.get(sessionId) || 0) + 1); notify(sessionId);
					let attached = true;
					return () => { if (!attached) return; attached = false; const n = consumers.get(sessionId) - 1; if (n > 0) consumers.set(sessionId, n); else consumers.delete(sessionId); notify(sessionId); };
				},
				attached: sessionId => consumers.has(sessionId)
			});
		}
		const tavernStageLeases = createTavernStageLeases();

		// Which plugin view (stage, turn text) a game shows, remembered per browser / per card.
		const TAVERN_VIEW_BUILTIN = "dsh-tavern:builtin";
		function useTavernPluginViewChoice(all, storageBase, sessionId) {
			useTavernUiExtensions();
			const scopes = useTavernCardPluginScopes(), [, setVersion] = React.useState(0);
			const views = all.filter(entry => tavernPluginAllowed(entry.owner, sessionId));
			const cardView = views.find(entry => Array.isArray(scopes[entry.owner]) && scopes[entry.owner].length) || null;
			const snapshot = cardView && sessionId ? liveTavernView.getSnapshot(sessionId).view : null;
			const storageKey = cardView && snapshot && snapshot.card ? storageBase + ":" + snapshot.card.path : storageBase;
			let chosen = "";
			try { chosen = window.localStorage.getItem(storageKey) || ""; } catch (_) {}
			const view = chosen === TAVERN_VIEW_BUILTIN ? null : views.find(entry => entry.key === chosen) || cardView || views[0] || null;
			const choose = key => { try { window.localStorage.setItem(storageKey, key); } catch (_) {} setVersion(v => v + 1); };
			return { views, view, card: Boolean(cardView), choose };
		}
		function TavernPluginViewSwitch(props) {
			if (!props.choice.views.length) return null;
			const current = props.choice.view ? props.choice.view.key : TAVERN_VIEW_BUILTIN;
			return React.createElement(InlineField, { kind: "menu", label: props.label, className: props.className, value: current, onCommit: props.choice.choose,
				options: [{ key: TAVERN_VIEW_BUILTIN, label: (globalThis.__dshTavernT?.("common.09ceea76") ?? "内置") }].concat(props.choice.views).map(e => ({ value: e.key, label: e.label, title: e.owner || undefined })) });
		}

		function useTavernTurnView(sessionId) {
			const views = tavernUiExtensions.turnViews();
			const choice = useTavernPluginViewChoice(views.filter(e => !e.after), "dsh-tavern-turn-view", sessionId);
			return { ...choice, after: views.filter(e => e.after && tavernPluginAllowed(e.owner, sessionId)) };
		}
		function TavernTurnPluginView({ view, input, fallback }) {
			const renderBubbles = (lines, { stageReader } = {}) => {
				const pageId = stageReader?.pageId, panelId = stageReader?.panelId;
				const reader = typeof pageId === "string" && pageId && typeof panelId === "string"
					&& tavernUiExtensions.stagePanel(input.gameId, view.owner, panelId)?.stageReader;
				const rows = lines.map(({ id, alias, name, mood, text, recording, stageAnchor }) => ({ id, alias, name, mood, text,
					recording: recording ? tavernPluginAssetUrl(view.owner, recording) : null,
					stageTarget: reader && typeof stageAnchor === "string" && stageAnchor.length > 0 && stageAnchor.length <= 128
						? { page: pageId, reader: { plugin: view.owner, id: panelId, anchor: stageAnchor } } : null }));
				return rows.length ? React.createElement(TavernPluginDialogueBubbles, { sessionId: input.gameId,
					owner: JSON.stringify([input.gameId, input.turn, view.key]), lines: rows }) : null;
			};
			const rendered = view.render({ ...input, renderBubbles });
			return rendered === null || rendered === undefined ? fallback : rendered;
		}
		/** A turn's story in the chosen plugin look; Tavern's own rendering when there is none or it fails. */
		function tavernTurnViewElement(choice, input, body) {
			if (!choice) return body;
			const h = React.createElement;
			const render = (view, fallback) => h(tavernPluginBoundary(), { key: view.key, owner: view.owner, fallback },
				h(TavernTurnPluginView, { view, input: { ...input, children: fallback }, fallback }));
			const main = choice.view ? render(choice.view, h(React.Fragment, null, body)) : body;
			return choice.after.length ? h(React.Fragment, null, main, ...choice.after.map(view => render(view, null))) : main;
		}

		function tavernPluginStatusSection(title, body) {
			const h = React.createElement;
			return h("section", { className: "dsh-tavern-status-section dsh-tavern-plugin-status-section" },
				h("div", { className: "dsh-tavern-status-label" }, title), body);
		}
		function TavernPluginStatusSection({ section, sessionId }) {
			const body = section.render({ gameId: sessionId });
			return body ? tavernPluginStatusSection(section.title, body) : null;
		}
		/** Plugins' own sections of 酒馆状态, and the switch for how turn text is shown when a plugin offers one. */
		function TavernPluginStatusSections({ sessionId }) {
			const h = React.createElement;
			useTavernUiExtensions();
			const turnView = useTavernTurnView(sessionId);
			const sections = tavernUiExtensions.statusSections().filter(s => tavernPluginAllowed(s.owner, sessionId));
			const label = (globalThis.__dshTavernT?.("pluginExtensions.add8a41b") ?? "正文样式");
			return h(React.Fragment, null,
				turnView.views.length ? h("section", { className: "dsh-tavern-status-section" },
					h("div", { className: "dsh-tavern-status-label" }, label),
					h(TavernPluginViewSwitch, { choice: turnView, label, className: "dsh-tavern-turn-view-switch" })) : null,
				sections.map(section => {
					const error = h("div", { className: "dsh-tavern-plugin-error" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.ed57a909", { p0: section.owner }) : ("插件 " + section.owner + " 的内容出错了")));
					return h(tavernPluginBoundary(), { key: section.key + ":" + sessionId, owner: section.owner, fallback: tavernPluginStatusSection(section.title, error) },
						h(TavernPluginStatusSection, { section, sessionId }));
				}));
		}
		/** Plugins' header tools of a game (registerHeaderTool): in the header, or as rows of the phone's ⋯ menu (menu). */
		function TavernPluginHeaderTool({ tool, sessionId, menu }) { return tool.render({ gameId: sessionId, menu: menu === true }) || null; }
		function TavernPluginHeaderTools({ sessionId, menu }) {
			const h = React.createElement;
			useTavernUiExtensions();
			return h(React.Fragment, null, tavernUiExtensions.headerTools().filter(t => tavernPluginAllowed(t.owner, sessionId)).map(tool =>
				h(tavernPluginBoundary(), { key: tool.key + ":" + sessionId, owner: tool.owner, fallback: null }, h(TavernPluginHeaderTool, { tool, sessionId, menu }))));
		}
		function useTavernUiExtensions() {
			useTavernCardPluginScopes();
			return React.useSyncExternalStore(tavernUiExtensions.subscribe, tavernUiExtensions.getSnapshot, tavernUiExtensions.getSnapshot);
		}

		// stage: what the stage lends the panel it opened (stage.borrow); absent in the sidebar.
		function TavernStagePluginPanel({ sessionId, plugin, id, stagePageId, reader, entryAnchor, stage }) {
			useTavernUiExtensions();
			useTavernCardPluginScopes();
			const panel = tavernUiExtensions.stagePanel(sessionId, plugin, id), h = React.createElement;
			if (!panel) return h("p", { role: "status" }, (globalThis.__dshTavernT?.("pluginExtensions.00a8858e") ?? "这局游戏的插件面板已不可用。"));
			return h(tavernPluginBoundary(), {
				owner: panel.owner, fallback: h("p", { role: "alert" }, (globalThis.__dshTavernT?.("pluginExtensions.e9f6e3ad") ?? "插件面板加载失败。"))
			}, h(panel.render, { gameId: sessionId, visible: true, stagePageId, stage, ...(panel.stageReader && reader ? { reader, entryAnchor } : {}) }));
		}
		async function findTavernStagePluginPanel(sessionId, plugin, id) {
			await tavernCardPluginScopes.load();
			const panel = tavernUiExtensions.stagePanel(sessionId, plugin, id);
			return panel ? { title: panel.title, size: panel.stageSize, ...(panel.stageReader ? { stageReader: true } : {}) } : null;
		}

		// Created on first use: React is the host's, not available at bundle load.
		let tavernPluginBoundaryClass = null;
		function tavernPluginBoundary() {
			if (tavernPluginBoundaryClass) return tavernPluginBoundaryClass;
			tavernPluginBoundaryClass = class TavernPluginBoundary extends React.Component {
				constructor(props) { super(props); this.state = { failed: false }; }
				static getDerivedStateFromError() { return { failed: true }; }
				componentDidCatch(error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: this.props.owner }) : ("插件 " + this.props.owner)), error); } catch (_) {} }
				render() { return this.state.failed ? (this.props.fallback === undefined ? null : this.props.fallback) : this.props.children; }
			};
			return tavernPluginBoundaryClass;
		}

		// Per-session index of turns holding plugin items; refreshed by the host signal.
		const tavernPluginMediaIndex = (() => {
			const entries = new Map();
			const entryFor = sid => {
				let entry = entries.get(sid);
				if (!entry) { entry = { turns: new Set(), version: 0, listeners: new Set(), stop: null, revision: 0 }; entries.set(sid, entry); }
				return entry;
			};
			async function refresh(sid) {
				const entry = entryFor(sid), requested = ++entry.revision;
				try {
					const result = await rpc("pluginMediaTurns", {}, sid);
					if (requested !== entry.revision) return;
					entry.turns = new Set((result.turns || []).map(Number));
				} catch (_) { if (requested !== entry.revision) return; }
				entry.version += 1;
				Array.from(entry.listeners).forEach(fn => fn());
			}
			return {
				subscribe(sid, listener) {
					const entry = entryFor(sid);
					entry.listeners.add(listener);
					if (!entry.stop) {
						let stop = () => {};
						try {
							if (tavernSessionSignals && typeof tavernSessionSignals.subscribe === "function")
								stop = tavernSessionSignals.subscribe(sid, "plugin-media", () => { void refresh(sid); });
						} catch (_) {}
						entry.stop = stop;
						void refresh(sid);
					}
					return () => { entry.listeners.delete(listener); if (!entry.listeners.size) { entry.stop(); entries.delete(sid); } };
				},
				version: sid => entries.get(sid) ? entries.get(sid).version : 0,
				has: (sid, turn) => Boolean(entries.get(sid) && entries.get(sid).turns.has(Number(turn)))
			};
		})();

		function useTavernPluginMedia(sessionId, turn, enabled) {
			const subscribe = React.useCallback(fn => sessionId ? tavernPluginMediaIndex.subscribe(sessionId, fn) : () => {}, [sessionId]);
			const indexVersion = React.useSyncExternalStore(subscribe, () => tavernPluginMediaIndex.version(sessionId));
			const wanted = Boolean(enabled && sessionId && turn > 0 && tavernPluginMediaIndex.has(sessionId, turn));
			const [state, setState] = React.useState({ key: null, items: [] });
			React.useEffect(() => {
				let active = true;
				if (!wanted) { setState({ key: null, items: [] }); return; }
				rpc("pluginMediaForTurn", { turn }, sessionId).then(r => {
					if (active) setState({ key: r.key || null, items: Array.isArray(r.items) ? r.items : [] });
				}, () => {});
				return () => { active = false; };
			}, [sessionId, turn, wanted, indexVersion]);
			return state;
		}

		function tavernPluginMediaUrl(sessionId, item, version) {
			const query = { sessionId, id: item.id, v: String(item.updatedAt || "") };
			if (version !== undefined) query.version = String(version);
			return "/api/dsh-tavern/plugin-media?" + new URLSearchParams(query).toString();
		}

		// Per-turn status of the 配图 button: planning placeholder, then a short notice on skip/failure.
		const tavernIllustrationDrafts = (() => {
			const states = new Map(), listeners = new Set();
			const emit = () => { Array.from(listeners).forEach(fn => fn()); };
			return {
				get: (sid, turn) => states.get(sid + ":" + turn) || null,
				set(sid, turn, value) { const key = sid + ":" + turn; if (value) states.set(key, value); else states.delete(key); emit(); },
				subscribe: fn => { listeners.add(fn); return () => { listeners.delete(fn); }; }
			};
		})();
		const TAVERN_ILLUSTRATION_NOTICE_MS = 8000;
		// Standalone helper tested directly: calls onStart once the turn gains a new plugin item.
		async function watchTavernIllustrationStart(sessionId, turn, onStart) {
			const read = () => rpc("pluginMediaForTurn", { turn }, sessionId).then(r => Array.isArray(r && r.items) ? r.items : []);
			let known;
			try { known = new Set((await read()).map(item => item.id)); } catch (_) { return null; }
			let stopped = false, unsubscribed = false;
			const stop = tavernPluginMediaIndex.subscribe(sessionId, () => {
				if (stopped || !tavernPluginMediaIndex.has(sessionId, turn)) return;
				read().then(items => { if (!stopped && items.some(item => !known.has(item.id))) { stopped = true; onStart(); } }, () => {});
			});
			return () => { stopped = true; if (!unsubscribed) { unsubscribed = true; stop(); } };
		}
		// Standalone helper tested directly: runs illustrator.draw and tracks accepted/planning/notice state.
		async function runTavernIllustrator(illustrator, sessionId, turn, instruction, onAccepted) {
			let normalizedInstruction;
			if (instruction !== undefined) {
				if (typeof instruction !== "string") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.644a8a46") ?? "配图要求必须是文本"));
				normalizedInstruction = instruction.trim();
				if (normalizedInstruction.length > 2000) throw new RangeError((globalThis.__dshTavernT?.("common.591e0d8c") ?? "配图要求不能超过 2000 字"));
			}
			const planning = { planning: true };
			tavernIllustrationDrafts.set(sessionId, turn, planning);
			let draft = null, failure = null, accepted = false, stopWatch = null;
			const accept = () => { if (accepted) return; accepted = true; if (stopWatch) stopWatch(); onAccepted(); };
			try {
				if (onAccepted) stopWatch = await watchTavernIllustrationStart(sessionId, turn, accept);
				const request = { gameId: sessionId, turn };
				if (normalizedInstruction) request.instruction = normalizedInstruction;
				const result = await illustrator.draw(request);
				const notice = result && typeof result.notice === "string" ? result.notice.trim() : "";
				if (notice) draft = { text: notice.slice(0, 200) };
				if (onAccepted) accept();
			} catch (error) { failure = error; draft = { text: String(error && error.message || error).slice(0, 200), failed: true }; }
			finally { if (stopWatch) stopWatch(); }
			if (tavernIllustrationDrafts.get(sessionId, turn) === planning) {
				tavernIllustrationDrafts.set(sessionId, turn, draft);
				if (draft) setTimeout(() => { if (tavernIllustrationDrafts.get(sessionId, turn) === draft) tavernIllustrationDrafts.set(sessionId, turn, null); }, TAVERN_ILLUSTRATION_NOTICE_MS);
			}
			if (failure && instruction !== undefined) throw failure;
		}
		const TAVERN_ILLUSTRATE_TITLE = (globalThis.__dshTavernT?.("pluginExtensions.a7f0bb57") ?? "点击直接配图；长按或右键填写本次画面要求");
		// Standalone hook tested directly: click draws, long press / right click / Shift+F10 opens manual prompt.
		function useTavernIllustratePress(busy, draw, openManual) {
			const pressRef = React.useRef(null), suppressRef = React.useRef(false);
			const clear = () => { if (pressRef.current) clearTimeout(pressRef.current.timer); pressRef.current = null; };
			const manual = () => { suppressRef.current = true; clear(); openManual(); };
			const cancelPress = () => { if (pressRef.current) { clear(); suppressRef.current = true; } };
			React.useEffect(() => clear, []);
			return {
				release: () => { suppressRef.current = false; },
				handlers: {
					onClick: event => { if (suppressRef.current) { suppressRef.current = false; event.preventDefault(); return; } return draw(); },
					onPointerDown(event) {
						if (busy || event.button !== 0 || event.isPrimary === false) return;
						suppressRef.current = false; clear();
						const press = { id: event.pointerId, x: event.clientX, y: event.clientY, timer: null };
						press.timer = setTimeout(() => { if (pressRef.current !== press) return; pressRef.current = null; manual(); }, 550);
						pressRef.current = press;
					},
					onPointerMove(event) {
						const press = pressRef.current;
						if (press && press.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) { clear(); suppressRef.current = true; }
					},
					onPointerUp: event => { if (pressRef.current && pressRef.current.id === event.pointerId) clear(); },
					onPointerCancel: cancelPress,
					onPointerLeave: cancelPress,
					onContextMenu: event => { event.preventDefault(); event.stopPropagation(); manual(); },
					onKeyDown: event => { if (event.shiftKey && event.key === "F10") { event.preventDefault(); manual(); } }
				}
			};
		}
		function TavernIllustrationDraft({ sessionId, turn, items }) {
			const subscribe = React.useCallback(fn => tavernIllustrationDrafts.subscribe(fn), []);
			const draft = React.useSyncExternalStore(subscribe, () => tavernIllustrationDrafts.get(sessionId, turn));
			const known = React.useRef({ draft: null, ids: null });
			const ids = (items || []).map(item => item.id);
			if (known.current.draft !== draft) known.current = { draft, ids: new Set(ids) };
			if (!draft || (draft.planning && ids.some(id => !known.current.ids.has(id)))) return null;
			return React.createElement("figure", { className: "dsh-tavern-plugin-media dsh-tavern-illustration" },
				React.createElement("div", { className: draft.failed ? "dsh-tavern-plugin-media-failed" : "dsh-tavern-plugin-media-pending", role: draft.failed ? "alert" : "status" }, draft.planning ? (globalThis.__dshTavernT?.("common.3ba01997") ?? "正在整理画面…") : draft.text));
		}

		// Self-contained illustration card (extracted standalone by browser smoke tests).
		function TavernIllustrationCard(props) {
			const h = React.createElement, item = props.item, illustrator = props.illustrator;
			const askConfirm = useTavernConfirm(props.sessionId);
			const history = item.history || [], count = history.length + (item.attachment ? 1 : 0);
			const [selected, setSelected] = React.useState(count - 1);
			const [busy, setBusy] = React.useState(false), [error, setError] = React.useState("");
			const [panel, setPanel] = React.useState(null), [draft, setDraft] = React.useState("");
			React.useEffect(() => { setSelected(count - 1); setError(""); }, [item.updatedAt, count]);
			const index = Math.min(Math.max(selected, 0), count - 1), current = index === history.length;
			const url = count ? tavernPluginMediaUrl(props.sessionId, item, current ? undefined : index) : "";
			const working = item.status === "pending" || Boolean(item.activity);
			const context = { gameId: props.sessionId, turn: props.turn, textVersion: item.textVersion, item };
			const btn = (label, p) => h("button", Object.assign({ type: "button", className: "dsh-tavern-btn" }, p), label);
			async function run(name, extra) {
				if (busy || !illustrator[name]) return;
				setBusy(true); setError("");
				try { await illustrator[name](Object.assign({}, context, extra || {})); setPanel(null); setDraft(""); }
				catch (e) { setError(String(e && e.message || e)); }
				finally { setBusy(false); }
			}
			async function removeVersion() {
				if (busy || !await askConfirm(count > 1 ? (globalThis.__dshTavernT?.("pluginExtensions.70f9ff2d") ?? "其他版本保留。") : (globalThis.__dshTavernT?.("pluginExtensions.79ede038") ?? "插图会从这一轮移除。"), { title: count > 1 ? (globalThis.__dshTavernT?.("pluginExtensions.6f9e046b") ?? "删除这一张？") : (globalThis.__dshTavernT?.("pluginExtensions.6816effd") ?? "删除这张插图？"), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "illustration" })) return;
				setBusy(true); setError("");
				try { await rpc("removePluginMediaVersion", { sessionId: props.sessionId, itemId: item.id, version: current || !count ? null : index }, props.sessionId); }
				catch (e) { setError(String(e && e.message || e)); }
				finally { setBusy(false); }
			}
			const open = kind => { setPanel(kind); setDraft(kind === "prompt" ? String((current ? item.prompt : history[index] && history[index].prompt) || item.prompt || "") : ""); };
			const extraActions = tagEdit => (item.actions || []).length && illustrator.action ? item.actions.map(entry =>
				btn(entry.label, { key: entry.id, "data-dsh-illustration-action": tagEdit && current && entry.id === "image-edit" ? entry.id : undefined, disabled: busy,
					onClick: async () => { if (entry.confirm && !await askConfirm(entry.confirm)) return; return run("action", { actionId: entry.id }); } })) : null;
			const progress = item.activity ? item.activity.progress : item.progress;
			const workingLabel = (item.activity ? item.activity.label : (globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中")) + (typeof progress === "number" && progress > 0 && progress < 1 ? " " + Math.round(progress * 100) + "%" : "…");
			const canCancel = illustrator.cancel && (item.status === "pending" || item.activity && item.activity.cancellable);
			const trimmed = draft.trim();
			const panelCfg = panel === "redraw" ? {
				region: (globalThis.__dshTavernT?.("pluginExtensions.ce7a7acc") ?? "重画插图"), maxLength: 2000, rows: 2,
				aria: (globalThis.__dshTavernT?.("pluginExtensions.667db23b") ?? "重画意见（选填）"),
				placeholder: (globalThis.__dshTavernT?.("pluginExtensions.33001638") ?? "想怎么改？例如：改成雨夜，镜头拉近。留空则重新构思画面，或用同一份提示词再画一张"),
				submit: () => run("revise", { instruction: trimmed }),
				submitDisabled: busy,
				submitTitle: trimmed ? (globalThis.__dshTavernT?.("pluginExtensions.da20312b") ?? "按意见改写这张图的提示词后重画") : (globalThis.__dshTavernT?.("pluginExtensions.eb34de0f") ?? "重新整理这张图的提示词再画，多跑一次文字模型"),
				submitLabel: trimmed ? (globalThis.__dshTavernT?.("pluginExtensions.357d6043") ?? "按意见重画") : (globalThis.__dshTavernT?.("pluginExtensions.70cb5c07") ?? "重新整理提示词"),
				extra: illustrator.redraw && !trimmed ? btn((globalThis.__dshTavernT?.("pluginExtensions.449ec263") ?? "同提示词重画"), { title: (globalThis.__dshTavernT?.("pluginExtensions.f578cdc4") ?? "提示词不变，只换随机种子再画一张"), disabled: busy, onClick: () => run("redraw") }) : null
			} : panel === "prompt" || panel === "add" ? {
				region: panel === "prompt" ? (globalThis.__dshTavernT?.("common.db67c7a8") ?? "改提示词重画") : (globalThis.__dshTavernT?.("pluginExtensions.65bed295") ?? "新增插图"),
				maxLength: 12000, rows: panel === "prompt" ? 6 : 2,
				aria: panel === "prompt" ? (globalThis.__dshTavernT?.("pluginExtensions.dc3e324e") ?? "画面提示词") : (globalThis.__dshTavernT?.("pluginExtensions.01954915") ?? "新插图想画什么（选填）"),
				placeholder: panel === "prompt" ? (globalThis.__dshTavernT?.("pluginExtensions.72a80aee") ?? "直接写画面提示词") : (globalThis.__dshTavernT?.("pluginExtensions.85960f5a") ?? "想画哪个场景？留空由插件另选一个不同的场景"),
				submit: () => run(panel === "prompt" ? "editPrompt" : "add", panel === "prompt" ? { prompt: trimmed } : { instruction: trimmed }),
				submitDisabled: busy || panel === "prompt" && !trimmed,
				submitLabel: panel === "prompt" ? (globalThis.__dshTavernT?.("pluginExtensions.e0424f48") ?? "用这段重画") : (globalThis.__dshTavernT?.("pluginExtensions.65bed295") ?? "新增插图")
			} : null;
			return h("figure", { className: "dsh-tavern-plugin-media dsh-tavern-illustration", "data-kind": item.kind, "data-owner": item.owner,
				"data-dti-plan-align": item.data?.imageLayout?.align, "data-dti-plan-width": item.data?.imageLayout?.width,
				"data-dti-plan-wrap": item.data?.imageLayout?.wrap },
				url ? h("button", { type: "button", className: "dsh-tavern-image-preview", "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.178b8dde") ?? "放大插图"), onClick: e => openSceneImagePreview(url, e.currentTarget, current && illustrator.editPrompt && !busy && !working ? () => open("prompt") : null) },
					h("img", { src: url, alt: item.caption || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"), loading: "lazy" })) : null,
				item.caption && url ? h("figcaption", null, current ? item.caption : history[index] && history[index].caption || item.caption) : null,
				url ? h("div", { className: "dsh-tavern-image-actions" },
					btn((globalThis.__dshTavernT?.("pluginExtensions.0e2f36da") ?? "删除图片"), { disabled: busy || working, onClick: removeVersion }),
					count > 1 ? h(React.Fragment, null,
						btn("‹", { "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.b7477332") ?? "上一张插图"), disabled: index <= 0, onClick: () => setSelected(index - 1) }),
						h("span", null, `${index + 1} / ${count}`),
						btn("›", { "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.2495b930") ?? "下一张插图"), disabled: index >= count - 1, onClick: () => setSelected(index + 1) })) : null,
					illustrator.revise || illustrator.redraw ? btn((globalThis.__dshTavernT?.("common.628ea455") ?? "重画"), { "data-dsh-illustration-action": current ? "redraw" : undefined,
						title: illustrator.revise ? undefined : (globalThis.__dshTavernT?.("pluginExtensions.eb34f851") ?? "按这张图的提示词再画一张，旧图保留为上一个版本"), disabled: busy || working,
						onClick: () => illustrator.revise ? open("redraw") : run("redraw") }) : null,
					illustrator.editPrompt ? btn((globalThis.__dshTavernT?.("pluginExtensions.bec41155") ?? "改提示词"), { title: (globalThis.__dshTavernT?.("pluginExtensions.02da670e") ?? "自己改这张图的提示词再画"), disabled: busy || working, onClick: () => open("prompt") }) : null,
					illustrator.add ? btn((globalThis.__dshTavernT?.("pluginExtensions.65bed295") ?? "新增插图"), { title: (globalThis.__dshTavernT?.("pluginExtensions.e2304509") ?? "为这一轮另选一个场景，再加一张插图"), disabled: busy, onClick: () => open("add") }) : null,
					extraActions(true)) : null,
				panelCfg ? h("div", { className: "dsh-tavern-image-adjust dsh-tavern-image-repaint", role: "region", "aria-label": panelCfg.region },
					h(TextArea, { value: draft, maxLength: panelCfg.maxLength, rows: panelCfg.rows, autoFocus: true, disabled: busy,
						"aria-label": panelCfg.aria, placeholder: panelCfg.placeholder, onChange: setDraft,
						onKeyDown: e => {
							if (e.key === "Escape" && !busy) setPanel(null);
							else if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy) { e.preventDefault(); panelCfg.submit(); }
						} }),
					h("div", { className: "dsh-tavern-image-repaint-actions" },
						h("button", { type: "button", className: "dsh-tavern-image-repaint-cancel", disabled: busy, onClick: () => setPanel(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
						panelCfg.extra || null,
						btn(panelCfg.submitLabel, { className: "dsh-tavern-btn dsh-tavern-image-repaint-submit", title: panelCfg.submitTitle, disabled: panelCfg.submitDisabled, onClick: panelCfg.submit }))) : null,
				working ? h("div", { className: "dsh-tavern-plugin-media-pending", role: "status" }, workingLabel,
					canCancel ? btn((globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"), { disabled: busy, onClick: () => run("cancel") }) : null) : null,
				!url && item.status === "failed" ? h("div", { className: "dsh-tavern-image-actions" },
					btn((globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"), { disabled: busy, onClick: removeVersion })) : null,
				!url && (item.actions || []).length && illustrator.action ? h("div", { className: "dsh-tavern-image-actions" }, extraActions(false)) : null,
				error || item.error ? h("span", { role: "alert", className: "dsh-tavern-settings-error" }, error || (item.status === "failed" ? (globalThis.__dshTavernT?.("pluginExtensions.2fd30ac6") ?? "生成失败：") : "") + item.error) : null);
		}

		function TavernPluginMediaItem(props) {
			useTavernUiExtensions();
			const h = React.createElement, item = props.item, sessionId = props.sessionId, turn = props.turn;
			const caption = item.caption ? h("figcaption", null, item.caption) : null;
			const isScoped = item.kind.indexOf("/") > 0;
			const illustrator = isScoped ? tavernUiExtensions.illustrator(item.kind) : null;
			if (illustrator && tavernPluginAllowed(illustrator.owner, sessionId))
				return h(tavernPluginBoundary(), { owner: illustrator.owner }, h(TavernIllustrationCard, { item, illustrator, sessionId, turn }));
			let body;
			if (isScoped) {
				const renderer = tavernUiExtensions.mediaRenderer(item.kind);
				if (!renderer) return null;
				body = h(tavernPluginBoundary(), { owner: renderer.owner }, h(renderer.render, { item: Object.assign({}, item, { url: item.attachment ? tavernPluginMediaUrl(sessionId, item) : "" }), gameId: sessionId, turn }));
			} else if (item.status === "pending") {
				body = h("div", { className: "dsh-tavern-plugin-media-pending", role: "status" }, typeof item.progress === "number" ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8e684e22", { p0: Math.round(item.progress * 100) }) : ("生成中… " + Math.round(item.progress * 100) + "%")) : (globalThis.__dshTavernT?.("common.3a98deb0") ?? "生成中…"));
			} else if (item.status === "failed") {
				body = h("div", { className: "dsh-tavern-plugin-media-failed", role: "status" }, item.error ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.7191485c", { p0: item.error }) : ("生成失败：" + item.error)) : (globalThis.__dshTavernT?.("pluginExtensions.64ba75d9") ?? "生成失败"));
			} else if (item.attachment) {
				const url = tavernPluginMediaUrl(sessionId, item);
				if (item.kind === "image") body = h("button", { type: "button", className: "dsh-tavern-image-preview", "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.178b8dde") ?? "放大插图"), onClick: e => openSceneImagePreview(url, e.currentTarget) }, h("img", { src: url, alt: item.caption || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"), loading: "lazy" }));
				else if (item.kind === "video") body = h("video", { src: url, controls: true, preload: "metadata", playsInline: true });
				else body = h("audio", { src: url, controls: true, preload: "metadata" });
			}
			if (!body) return null;
			return h("figure", { className: "dsh-tavern-plugin-media dsh-tavern-illustration", "data-kind": item.kind, "data-owner": item.owner,
				"data-dti-plan-align": item.data?.imageLayout?.align, "data-dti-plan-width": item.data?.imageLayout?.width,
				"data-dti-plan-wrap": item.data?.imageLayout?.wrap }, body, caption);
		}

		function TavernPluginMarker(props) {
			const { marker, match, sessionId, turn, streaming } = props;
			const fallback = React.createElement("span", null, match[0]);
			let rendered;
			try { rendered = marker.render({ match: match[0], groups: match.slice(1), gameId: sessionId, turn, streaming: Boolean(streaming) }); }
			catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: marker.owner }) : ("插件 " + marker.owner)), error); } catch (_) {} return fallback; }
			return rendered === null || rendered === undefined ? fallback : React.createElement(tavernPluginBoundary(), { owner: marker.owner, fallback }, rendered);
		}

		/** Context for renderTavernAssistantBlocks: which markers apply and which media still needs a place. */
		function createTavernPluginTextContext(input) {
			const markers = tavernUiExtensions.markers().filter(m => tavernPluginAllowed(m.owner, input.sessionId));
			const extras = new Map((input.extras || []).filter(e => e.anchor).map(e => [e.id, e]));
			const anchored = input.items.filter(i => i.anchor).concat(Array.from(extras.values()));
			if (!markers.length && !anchored.length) return null;
			const byId = new Map(input.items.map(i => [i.id, i])), placed = new Set(), patterns = markers.map(m => m.pattern);
			let anchors = input.streaming ? [] : anchored.map(i => ({ id: i.id, anchor: i.anchor, anchorPoint: i.anchorPoint }));
			const h = React.createElement;
			return {
				placed,
				prepare: parts => { anchors = resolvePluginTextAnchors(parts, anchors); },
				render(text, key, renderText, scripted) {
					const result = segmentPluginText(text, { part: key, markers: patterns, anchors: anchors.filter(a => !placed.has(a.id)) });
					result.placed.forEach(id => placed.add(id));
					if (result.segments.length === 1 && result.segments[0].kind === "text") return renderText(text, key, 0);
					let sourceOffset = 0;
					return h(React.Fragment, { key }, result.segments.map((seg, i) => {
						const offset = sourceOffset;
						if (seg.kind === "text") { sourceOffset += seg.text.length; return renderText(seg.text, i, offset); }
						if (seg.kind === "marker") sourceOffset += seg.match[0].length;
						if (seg.kind === "media") return h(React.Fragment, { key: i }, seg.ids.map(id => {
							if (extras.has(id)) return h(React.Fragment, { key: id }, extras.get(id).render());
							const media = h(TavernPluginMediaItem, { key: id, item: byId.get(id), sessionId: input.sessionId, turn: input.turn });
							return scripted ? h(TavernScriptLayerMedia, { key: id, id }, media) : media;
						}));
						return h(TavernPluginMarker, { key: i, marker: markers[seg.marker], match: seg.match, sessionId: input.sessionId, turn: input.turn, streaming: input.streaming });
					}));
				},
				renderHtmlMarkers(html) {
					if (!markers.length) return { html, after: null };
					const extracted = extractPluginMarkers(html, patterns);
					if (!extracted.markers.length) return { html, after: null };
					return { html: extracted.html, after: extracted.markers.map((seg, i) =>
						h(TavernPluginMarker, { key: "marker:" + i, marker: markers[seg.marker], match: seg.match, sessionId: input.sessionId, turn: input.turn, streaming: input.streaming })) };
				}
			};
		}

		function TavernPluginActionButtons(props) {
			useTavernUiExtensions();
			const [busy, setBusy] = React.useState(""), context = props.context;
			const report = (owner, err) => { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), err); } catch (_) {} };
			const visible = props.actions.filter(entry => {
				if (!entry.when) return true;
				try { return Boolean(entry.when(Object.assign({}, context))); }
				catch (error) { report(entry.owner, error); return false; }
			});
			if (!visible.length) return null;
			return React.createElement("div", { className: props.className }, visible.map(entry => {
				const key = entry.owner + ":" + entry.id;
				return React.createElement("button", { key, type: "button", className: props.buttonClassName, title: entry.owner, disabled: Boolean(busy) || props.disabled, onClick: async () => {
					setBusy(key);
					try { await entry.run(Object.assign({}, context)); }
					catch (error) { report(entry.owner, error); }
					finally { setBusy(""); }
				} }, busy === key ? entry.label + "…" : entry.label);
			}));
		}

		function TavernPluginMessageActions({ sessionId, turn, settled, text }) {
			useTavernUiExtensions();
			const actions = tavernUiExtensions.messageActions().filter(e => tavernPluginAllowed(e.owner, sessionId));
			return actions.length ? React.createElement(TavernPluginActionButtons, { actions, className: "dsh-tavern-plugin-message-actions", buttonClassName: "dsh-tavern-btn",
				context: { gameId: sessionId, turn, settled, text: String(text || "") } }) : null;
		}

		function TavernPluginComposerActions({ sessionId, turn, running }) {
			useTavernUiExtensions();
			const actions = tavernUiExtensions.composerActions().filter(e => tavernPluginAllowed(e.owner, sessionId));
			return actions.length ? React.createElement(TavernPluginActionButtons, { actions, className: "dsh-tavern-plugin-composer-actions", buttonClassName: "dsh-tavern-choice-trigger",
				disabled: running, context: { gameId: sessionId, turn, busy: Boolean(running) } }) : null;
		}

		function tavernCardListViewCard(card) {
			return {
				path: card.path, name: card.displayName || card.name || (globalThis.__dshTavernT?.("common.79091c93") ?? "未命名人物卡"),
				fileName: String(card.path).replace(/\\/g, "/").split("/").pop(),
				imageUrl: card.hasImage ? tavernCardImageUrl(card.path) : "",
				script: card.script ? { title: card.script.title } : null,
				tags: Array.isArray(card.tags) ? card.tags : [], starred: Boolean(card.starred), error: card.readError || ""
			};
		}

		// Tavern's cover grid (2–6 columns per place, remembered).
		const TAVERN_CARD_GRID_COLUMNS = [2, 3, 4, 5, 6];
		function useTavernCardGridColumns(place) {
			const [columns, setColumns] = React.useState(() => readTavernCardGridColumns(place));
			return [columns, next => {
				const value = Math.min(TAVERN_CARD_GRID_COLUMNS[TAVERN_CARD_GRID_COLUMNS.length - 1], Math.max(TAVERN_CARD_GRID_COLUMNS[0], next));
				setColumns(value);
				try { window.localStorage.setItem("dsh-tavern-card-grid-cols-" + place, String(value)); } catch (_) {}
			}];
		}
		function readTavernCardGridColumns(place) {
			const fallback = place === "play" ? 6 : 4;
			try {
				const stored = window.localStorage.getItem("dsh-tavern-card-grid-cols-" + place) || window.localStorage.getItem("tavern-card-grid-cols-" + place);
				return Math.min(6, Math.max(2, Math.round(Number(stored) || fallback)));
			} catch (_) { return fallback; }
		}
		function TavernCardGridCover(props) {
			const card = props.card, [failed, setFailed] = React.useState(false);
			return card.imageUrl && !failed
				? React.createElement("img", { className: "dsh-tavern-card-grid-cover", src: card.imageUrl, alt: "", loading: "lazy", onError: () => setFailed(true) })
				: React.createElement("span", { className: "dsh-tavern-card-grid-cover placeholder", "aria-hidden": "true" }, card.name || "?");
		}
		function TavernCardGridItem({ input, card }) {
			const h = React.createElement, content = input.menu(card.path);
			const menuLabel = (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: card.name }) : (card.name + " 操作"));
			const menu = typeof packUi === "object" && packUi && packUi.useContextMenu ? packUi.useContextMenu({ label: menuLabel, content }) : null;
			const selected = input.isSelected(card.path), mention = input.mention(card.path);
			const script = card.script && card.script.title ? card.script.title : "", hasMenu = Boolean(menu && content);
			const title = card.error || [card.name,
				card.fileName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.fc8d22fd", { p0: card.fileName }) : ("文件：" + card.fileName)) : "",
				script ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.743d310c", { p0: script }) : ("剧本：" + script)) : (globalThis.__dshTavernT?.("pluginExtensions.ba286961") ?? "自由故事"),
				card.tags.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.93966fd0", { p0: card.tags.join("、") }) : ("标签：" + card.tags.join("、"))) : "",
				card.starred ? (globalThis.__dshTavernT?.("pluginExtensions.2d2cdabf") ?? "已收藏") : ""].filter(Boolean).join("\n");
			return h("div", Object.assign({ className: "dsh-tavern-card-grid-item" + (mention || hasMenu ? " has-corner" : "") + (input.selecting ? " picking" : "") + (selected ? " selected" : "") + (card.starred ? " starred" : "") + (card.error ? " broken" : "") }, menu && menu.target),
				h("button", Object.assign({ type: "button", className: "dsh-tavern-card-grid-open", title, "aria-label": card.name, "aria-pressed": input.selecting ? selected : undefined,
					disabled: input.busy || (!input.selecting && input.place === "play" && Boolean(card.error)), onClick: e => input.open(card.path, e) }, menu && menu.trigger),
					h(TavernCardGridCover, { key: card.imageUrl, card }),
					!card.imageUrl ? null : h("span", { className: "dsh-tavern-card-grid-copy" }, h("span", { className: "dsh-tavern-card-grid-name" }, card.name))),
				h("div", { className: "dsh-tavern-card-grid-band" },
					h("span", { className: "dsh-tavern-card-grid-tags", "aria-hidden": "true" }, card.tags.map(tag => h("span", { key: tag, className: "dsh-tavern-card-grid-tag" }, tag)))),
				input.selecting ? h("span", { className: "ap-check-mark dsh-tavern-card-grid-check", "aria-hidden": "true" }, selected ? h(packUi.Glyph, { name: "check" }) : null) : null,
				mention || hasMenu ? h("span", { className: "dsh-tavern-card-grid-corner" }, mention,
					hasMenu ? h("button", { type: "button", className: "dsh-tavern-card-grid-more", "aria-label": menuLabel, title: (globalThis.__dshTavernT?.("common.f3ea6d34") ?? "操作"), "aria-haspopup": "menu",
						onClick: e => { e.stopPropagation(); menu.show(e.currentTarget); } }, "⋯") : null) : null,
				menu && menu.layer);
		}
		function TavernCardGrid(props) {
			const h = React.createElement, input = props.input;
			if (!input.cards.length) return h(EmptyState, { text: (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"), icon: "search" });
			return h("div", { className: "dsh-tavern-card-grid-container" },
				h("div", { className: "dsh-tavern-card-grid" + (input.columns >= 5 ? " dense" : ""), style: { "--dsh-tavern-card-grid-cols": String(input.columns) } },
					input.cards.map(card => h(TavernCardGridItem, { key: card.path, card, input }))));
		}
		function TavernCardList(props) {
			const byPath = new Map(props.cards.map(c => [c.path, c])), batch = props.batch || {};
			const input = {
				place: props.place, columns: props.columns,
				cards: props.cards.map(c => { const v = tavernCardListViewCard(c); if (props.displayName) v.name = props.displayName(c); return v; }),
				busy: Boolean(props.busy), selecting: Boolean(batch.managing),
				isSelected: path => batch.managing && batch.isSelected(path),
				toggle: path => { if (!props.busy && batch.managing && byPath.has(path)) batch.toggle(path); },
				open(path, event) {
					const card = byPath.get(path);
					if (!card || props.busy) return;
					if (batch.managing) batch.toggle(path);
					else if (event && (event.ctrlKey || event.metaKey || event.shiftKey) && batch.begin) batch.begin([path]);
					else props.open(card);
				},
				menu: path => { const c = byPath.get(path); return c && props.menu && !batch.managing ? props.menu(c) : null; },
				mention: path => { const c = byPath.get(path); return c && props.mention && !batch.managing ? props.mention(c) : null; }
			};
			return React.createElement(TavernCardGrid, { key: props.place, input });
		}
