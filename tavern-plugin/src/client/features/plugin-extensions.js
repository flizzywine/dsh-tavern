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
			const mediaRenderers = new Map();
			const markers = [];
			const messageActions = [];
			const composerActions = [];
			const panels = new Map();
			const gameModeViews = new Map();
			const startGroups = [];
			const cardListViews = [];
			const statusSections = [];
			const stageSettings = [];
			const turnViews = [];
			const illustrators = [];
			const replyPresenters = [];
			const composerSlots = [];
			// Compact composer tools (apiVersion 10): icon-sized entries in the host's
			// trailing control row (conversation.input.right), where the model seat and the
			// submit action already live. Unlike composerSlots these never claim a dock row
			// above the input card, so they cannot push the transcript up or sit on top of it.
			const composerTools = [];
			const headerTools = [];
			const modeLaunchers = new Map();
			const workbenchTaskRenderers = [];
			const scriptReaderExtensions = [];
			const variableReceiptSummaries = [];
			// Latest reply per session, fed by the observer in the composer dock (reply-observer.js):
			// the card workbench has no transcript in Tavern's session view, so DSH's own Chat
			// snapshot (running step blocks + finalized nodes) is the source for every mode.
			const MAX_IDLE_REPLY_STATES = 16;
			const replyStates = new Map();
			const replySubscribers = new Map();
			const replyObservers = new Map();
			// A synchronous resource notice can interrupt a fan-out after the snapshot is
			// recorded but before every recipient has seen it. Keep that distinction local.
			const sending = new WeakMap();
			function dispatchSnapshot(state, recipients, send) {
				sending.set(state, recipients);
				try { send(); } finally { sending.delete(state); }
			}
			const replyPresenterFailures = new Map();
			const replyPresenterDisabled = new Set();
			const stageViewWarnedOwners = new Set();
			// packAssetUrl misses already reported in the console (plugin + reference).
			const packAssetMisses = new Set();
			// Work status (apiVersion 7): what a game is doing right now, for plugins such as a
			// companion pet. One shared record per session, fed by Tavern's live view and the
			// reply observer; success is a short pulse after a busy turn settles.
			const WORK_STATUS_SUCCESS_MS = 4000;
			const workStatusRecords = new Map();
			// Cooperative leases (apiVersion 7): at most one holder per (session, scope). The
			// holder is a plugin; a TTL and release-on-unload keep a crashed plugin from
			// holding a surface forever.
			const LEASE_DEFAULT_TTL_MS = 30 * 1000;
			const LEASE_MIN_TTL_MS = 1000;
			const LEASE_MAX_TTL_MS = 10 * 60 * 1000;
			const leases = new Map();
			const leaseWatchers = new Map();
			const latestLeaseEvent = new WeakMap();
			const listeners = new Set();
			// Tavern's own context, for the sidebar a plugin panel opens in (set at apply).
			let host = null;
			let panelOpener = null;
			let candidateRunner = null;
			let version = 0;
			function changed() { version += 1; Array.from(listeners).forEach(function (listener) { listener(); }); }
			function ownerOf(service) {
				const ctx = service && service.ctx;
				const fiber = ctx && (ctx[Symbol.for("cordis.shadow")] ? Object.getPrototypeOf(ctx) : ctx).fiber;
				return String(fiber && fiber.name || (globalThis.__dshTavernT?.("common.76fcd732") ?? "插件"));
			}
			function owned(service, register, label) {
				const ctx = service && service.ctx;
				return ctx && typeof ctx.effect === "function" ? ctx.effect(register, label) : register();
			}
			// Bind only the advertised methods, using the registering plugin's Cordis scope.
			function pluginCapabilities(ui) {
				return Object.freeze({
					assets: Object.freeze({pluginUrl: service.assetUrl.bind(ui), packUrl: service.packAssetUrl.bind(ui)}),
					store: Object.freeze({readPlugin: service.readPluginData.bind(ui), savePlugin: service.savePluginData.bind(ui)})
				});
			}
			function addTo(list, entry) {
				list.push(entry);
				changed();
				return function () { const index = list.indexOf(entry); if (index >= 0) { list.splice(index, 1); changed(); } };
			}
			function action(input, kind) {
				if (!input || typeof input.label !== "string" || !input.label.trim()) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.51275439", { p0: kind }) : (kind + " 需要 label")));
				if (typeof input.run !== "function") throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.f7501e2e", { p0: kind }) : (kind + " 需要 run 函数")));
				if (input.when !== undefined && typeof input.when !== "function") throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.2f750992", { p0: kind }) : (kind + " 的 when 必须是函数")));
				return { id: String(input.id || input.label), label: input.label.trim(), when: input.when, run: input.run };
			}
			// Mode lists retain internal tokens; composer slots also accept public "play".
			function modesOf(value, label) {
				const modes = value === undefined ? ["card"] : value;
				if (!Array.isArray(modes) || modes.length === 0 || modes.length > 8) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.af9f829e", { p0: label }) : (label + " 的 modes 需要 1–8 个模式名")));
				if (!modes.every(function (mode) { return typeof mode === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(mode); })) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.29b06d34", { p0: label }) : (label + " 的 modes 只能用小写字母、数字和连字符")));
				return Array.from(new Set(modes));
			}
			// The public ReplyState; cardSaved/changed come from the view's cardSave so a direct
			// tool save (no staged fields) still reads as "this turn changed the card".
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
					sessionId: String(sessionId || ""),
					mode: typeof input.mode === "string" ? input.mode : "",
					turn: turn,
					text: typeof input.text === "string" ? input.text : "",
					streaming: input.streaming === true,
					busy: input.busy === true,
					tool: typeof input.tool === "string" && input.tool !== "" ? input.tool : null,
					cardSave: save,
					cardSaved: savedHere && save.createsCard ? save.path : null,
					changed: savedHere && (save.changed || save.createsCard)
				};
			}
			// The input box of a game open in this page, for setInput / submitInput.
			function composerFor(input, label) {
				if (!input || typeof input.gameId !== "string" || !input.gameId) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.3d9eea2b", { p0: label }) : (label + " 需要 gameId")));
				if (typeof input.text !== "string") throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.eb1ad01b", { p0: label }) : (label + " 需要 text 字符串")));
				const scope = host && host.sessions && host.sessions.scope(input.gameId);
				const conversation = host && typeof host.get === "function" && host.get("conversation");
				if (!scope || !conversation) throw new Error((globalThis.__dshTavernT?.("pluginExtensions.13e5ca42") ?? "这一局没有在当前页面打开，无法使用输入框"));
				return { input: conversation.input.for(scope), text: input.text };
			}
			function currentReply(sessionId) {
				const record = replyStates.get(sessionId);
				if (record?.active && record.samePath()) return record.state;
			}
			function replySnapshot(sessionId) {
				const state = currentReply(String(sessionId || ""));
				return state || replyStateOf(sessionId, null);
			}
			// Called by the observer while a reply streams; identical states are dropped so a
			// Vue side repaint cannot feed itself back through the API.
			function publishReply(value) {
				const sessionId = String(value && value.sessionId || "");
				if (sessionId === "") return;
				let state = replyStateOf(sessionId, value);
				const text = JSON.stringify(state);
				const previous = replyStates.get(sessionId);
				// A composer remount resumes the same publication only for listeners that missed it.
				if (previous && previous.text === text && previous.samePath()) {
					if (previous.active) return;
					state = previous.state;
				}
				// A path round trip invalidates this publication, even before the next graph notice.
				// Keep the last state for work status, but never hand its text to another card.
				const live = typeof liveTavernView !== "undefined" && liveTavernView;
				const path = live && live.getSnapshot(sessionId).view?.card?.path;
				let valid = true;
				function samePath() {
					if (valid && live && live.getSnapshot(sessionId).view?.card?.path !== path) valid = false;
					return valid;
				}
				let unsubscribe = live ? live.subscribe?.(sessionId, samePath, [["card", "path"]], { deferLoad: true }) : null;
				const publication = { state, text, active: true, samePath, stop };
				function stop() {
					publication.active = false;
					unsubscribe?.();
					unsubscribe = null;
				}
				previous?.stop();
				replyStates.delete(sessionId);
				replyStates.set(sessionId, publication);
				if (replyStates.size > MAX_IDLE_REPLY_STATES) {
					let idleCount = 0;
					for (const id of replyStates.keys()) {
						if (!replySubscribers.has(id) && !workStatusRecords.has(id)) idleCount += 1;
					}
					for (const id of Array.from(replyStates.keys())) {
						if (idleCount <= MAX_IDLE_REPLY_STATES) break;
						if (id === sessionId || replySubscribers.has(id) || workStatusRecords.has(id)) continue;
						replyStates.get(id).stop();
						replyStates.delete(id);
						idleCount -= 1;
					}
				}
				const record = workStatusRecords.get(sessionId);
				const entries = new Set(replySubscribers.get(sessionId));
				dispatchSnapshot(state, entries, () => {
					if (record) refreshWorkStatus(record, { settle: true, notify: true });
					for (const entry of entries) {
						if (currentReply(sessionId) !== state) break;
						if (entry.last !== state && tavernPluginAllowed(entry.owner, sessionId)) entry.listener(state);
					}
				});
			}
			function presentReply(input) {
				const sessionId = String(input && input.sessionId || "");
				const mode = String(input && input.mode || "");
				if (sessionId === "" || mode === "") return null;
				const message = {
					sessionId: sessionId,
					turn: Math.max(0, Number(input.turn) || 0),
					text: String(input.text || ""),
					changed: input.changed === true,
					streaming: input.streaming === true
				};
				for (const presenter of replyPresenters) {
					if (presenter.modes.indexOf(mode) < 0) continue;
					if (!tavernPluginAllowed(presenter.owner, sessionId)) continue;
					const failureKey = presenter.owner + ":" + sessionId;
					if (replyPresenterDisabled.has(failureKey)) continue;
					let result;
					try { result = presenter.present(message); }
					catch (error) {
						const count = (replyPresenterFailures.get(failureKey) || 0) + 1;
						replyPresenterFailures.set(failureKey, count);
						if (count >= 3) replyPresenterDisabled.add(failureKey);
						try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: presenter.owner }) : ("插件 " + presenter.owner)), error); } catch (_) {}
						continue;
					}
					const summary = result && result.fold && typeof result.fold.summary === "string" ? result.fold.summary.replace(/\s+/g, " ").trim() : "";
					if (summary === "") continue;
					return { owner: presenter.owner, key: presenter.key, fold: { summary: summary.slice(0, 60) } };
				}
				return null;
			}

			// ---- work status (apiVersion 7) ----

			/** Raw fields of a session's live view; every read is defensive because a game may
			 * not be open in this page (or the host may be an older build). */
			function workStatusInput(sessionId) {
				let snapshot = null;
				try {
					if (typeof liveTavernView !== "undefined" && liveTavernView && typeof liveTavernView.getSnapshot === "function") snapshot = liveTavernView.getSnapshot(sessionId);
				} catch (_) {}
				const view = snapshot && snapshot.view || null;
				const reply = replyStates.get(String(sessionId || ""));
				let row = null;
				try {
					const list = host && host.sessions && host.sessions.list;
					if (list && typeof list.getSnapshot === "function") row = (list.getSnapshot().byId || {})[sessionId] || null;
				} catch (_) {}
				return {
					phase: String(snapshot && snapshot.phase || "idle"),
					viewError: String(snapshot && snapshot.error || ""),
					activity: view && view.activity && typeof view.activity === "object" ? view.activity : null,
					settleStatus: String(view && view.settleStatus || ""),
					settleError: String(view && view.settleError || ""),
					turn: Math.max(0, Number(view && view.latestAssistantTurn) || Number(reply && reply.state && reply.state.turn) || 0),
					reply: reply ? reply.state : null,
					running: !!(row && row.running === true)
				};
			}
			function workStatusBusy(input) {
				// The card workbench has no Tavern activity view; there the reply observer's
				// busy flag is the only signal that something is running.
				return input.running || !!(input.activity && input.activity.busy === true) || input.settleStatus === "running" || !!(input.reply && input.reply.busy === true);
			}
			/** The public shape: plain data only, so a plugin can compare or serialize it. */
			function projectWorkStatus(sessionId, input, record) {
				const now = Date.now();
				const activity = input.activity;
				const reply = input.reply;
				const tool = reply && typeof reply.tool === "string" && reply.tool ? reply.tool : null;
				const busy = workStatusBusy(input);
				let state = "idle", reason = "idle", error = "";
				if (input.viewError) { state = "error"; reason = "load"; error = input.viewError; }
				else if (input.settleStatus === "error") { state = "error"; reason = "settlement"; error = input.settleError || (globalThis.__dshTavernT?.("common.706c1722") ?? "后台结算失败"); }
				else if (busy) {
					// A question waiting for the player is not "working": the reply is blocked on
					// them, and a companion should look at the player rather than busy itself.
					if (tool === "ask_user_question") { state = "waiting"; reason = "question"; }
					else if (tool) { state = "working"; reason = "tool"; }
					else if (input.settleStatus === "running" || activity && activity.role === "settlement") { state = "working"; reason = "settlement"; }
					else if (reply && reply.streaming) { state = "thinking"; reason = "streaming"; }
					else { state = "thinking"; reason = "busy"; }
				} else if (record && record.successUntil > now) { state = "success"; reason = "settled"; }
				return {
					sessionId: String(sessionId || ""),
					state: state,
					reason: reason,
					busy: busy,
					turn: input.turn,
					tool: tool,
					phase: input.phase,
					role: activity && typeof activity.role === "string" ? activity.role : null,
					error: error,
					updatedAt: now
				};
			}
			function workStatusSame(left, right) {
				return !!left && !!right && left.state === right.state && left.reason === right.reason && left.busy === right.busy
					&& left.turn === right.turn && left.tool === right.tool && left.phase === right.phase && left.role === right.role && left.error === right.error;
			}
			function notifyWorkStatus(record) {
				const entries = new Set(record.listeners), state = record.state;
				dispatchSnapshot(state, entries, () => {
					for (const entry of entries) {
						if (!workStatusSame(state, record.state)) break;
						if (tavernPluginAllowed(entry.owner, record.sessionId)) entry.listener(state);
					}
				});
			}
			/**
			 * Recompute one session's status. `settle` turns a busy→idle edge into a success
			 * pulse; `notify` decides whether subscribers hear about a change (the first
			 * computation is handed to the new subscriber by watchWorkStatus itself).
			 */
			function refreshWorkStatus(record, options) {
				const input = workStatusInput(record.sessionId);
				const busy = workStatusBusy(input);
				const now = Date.now();
				if (options && options.settle && record.busy && !busy && input.turn > 0 && input.settleStatus !== "error") {
					record.successUntil = now + WORK_STATUS_SUCCESS_MS;
					if (record.timer !== null) clearTimeout(record.timer);
					record.timer = setTimeout(function () {
						record.timer = null;
						record.successUntil = 0;
						refreshWorkStatus(record, { notify: true });
					}, WORK_STATUS_SUCCESS_MS);
				}
				if (busy && record.timer !== null) {
					clearTimeout(record.timer);
					record.timer = null;
					record.successUntil = 0;
				}
				const next = projectWorkStatus(record.sessionId, input, record);
				record.busy = busy;
				// An equal list notification must keep the snapshot that keys an interrupted delivery.
				if (workStatusSame(record.state, next)) return record.state;
				record.state = next;
				if (options && options.notify) notifyWorkStatus(record);
				return next;
			}
			function ensureWorkStatusRecord(sessionId) {
				const id = String(sessionId || "");
				let record = workStatusRecords.get(id);
				if (record) return record;
				record = { sessionId: id, state: null, busy: false, successUntil: 0, timer: null, listeners: new Set(), stopView: null, stopList: null };
				workStatusRecords.set(id, record);
				try {
					if (typeof liveTavernView !== "undefined" && liveTavernView && typeof liveTavernView.subscribe === "function") {
						const stop = liveTavernView.subscribe(id, function () { refreshWorkStatus(record, { settle: true, notify: true }); },
							[["activity"], ["settleStatus"], ["settleError"], ["latestAssistantTurn"], ["settlementTurn"]], { deferLoad: true });
						record.stopView = typeof stop === "function" ? stop : null;
					}
				} catch (_) {}
				try {
					const list = host && host.sessions && host.sessions.list;
					if (list && typeof list.subscribe === "function") {
						const stop = list.subscribe(function () { refreshWorkStatus(record, { settle: true, notify: true }); });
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

			function leaseKey(sessionId, scope) { return String(sessionId) + "\u0000" + String(scope); }
			function normalizeLeaseScope(value) {
				if (typeof value !== "string") return "";
				const scope = value.trim();
				return /^[a-z][a-z0-9._-]{0,31}$/.test(scope) ? scope : "";
			}
			function normalizeLeaseTtl(value) {
				if (value === undefined || value === null) return LEASE_DEFAULT_TTL_MS;
				if (typeof value !== "number" || !Number.isInteger(value) || value < LEASE_MIN_TTL_MS || value > LEASE_MAX_TTL_MS) return null;
				return value;
			}
			function leaseSnapshotOf(record) {
				return record ? { leaseId: record.leaseId, sessionId: record.sessionId, scope: record.scope, holder: record.owner, reason: record.reason, expiresAt: record.expiresAt } : null;
			}
			function leaseWatcherSet(key) {
				let set = leaseWatchers.get(key);
				if (!set) { set = new Set(); leaseWatchers.set(key, set); }
				return set;
			}
			function deliverLease(entry, snapshot, cause) {
				if (entry.waiting) entry.waiting.missed = null;
				try { entry.listener(snapshot ? Object.assign({}, snapshot) : null, cause); }
				catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.432528c1", { p0: entry.owner }) : ("插件 " + entry.owner + " 的占用锁回调")), error); } catch (_) {} }
			}
			function notifyLease(key, snapshot, cause) {
				const set = leaseWatchers.get(key);
				if (!set) return;
				// A synchronous callback can change this same lock, even without changing its ID.
				const event = { snapshot, cause };
				latestLeaseEvent.set(set, event);
				for (const entry of Array.from(set)) {
					if (latestLeaseEvent.get(set) !== event) break;
					if (!set.has(entry)) continue;
					if (tavernPluginAllowed(entry.owner, entry.sessionId)) deliverLease(entry, snapshot, cause);
					else if (entry.waiting) entry.waiting.missed = event;
				}
			}
			function purgeLease(key) {
				const record = leases.get(key);
				if (!record) return null;
				if (record.expiresAt > Date.now()) return record;
				leases.delete(key);
				if (record.timer !== null) { clearTimeout(record.timer); record.timer = null; }
				notifyLease(key, null, "expired");
				return null;
			}
			function armLeaseTimer(key, record, ttl) {
				if (record.timer !== null) clearTimeout(record.timer);
				record.timer = setTimeout(function () {
					const current = leases.get(key);
					if (!current || current.leaseId !== record.leaseId) return;
					purgeLease(key);
				}, ttl);
			}
			function readLease(sessionId, scope) {
				const normalized = normalizeLeaseScope(scope);
				if (typeof sessionId !== "string" || !sessionId || !normalized) return null;
				return leaseSnapshotOf(purgeLease(leaseKey(sessionId, normalized)));
			}
			function renewLease(handle, ttlMs) {
				const ttl = normalizeLeaseTtl(ttlMs);
				if (ttl === null) throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.2cad9e6e", { p0: LEASE_MIN_TTL_MS, p1: LEASE_MAX_TTL_MS }) : ("renew 的 ttlMs 必须是 " + LEASE_MIN_TTL_MS + "–" + LEASE_MAX_TTL_MS + " 的整数")));
				const key = leaseKey(handle.sessionId, handle.scope);
				const record = leases.get(key);
				if (!record || record.leaseId !== handle.leaseId || record.expiresAt <= Date.now()) {
					const error = new Error((globalThis.__dshTavernT?.("pluginExtensions.10986998") ?? "占用已失效：请重新 acquireLease"));
					error.code = "TAVERN_PLUGIN_LEASE_LOST";
					error.sessionId = handle.sessionId;
					error.scope = handle.scope;
					throw error;
				}
				record.expiresAt = Date.now() + ttl;
				armLeaseTimer(key, record, ttl);
				handle.expiresAt = record.expiresAt;
				notifyLease(key, leaseSnapshotOf(record), "renewed");
				return record.expiresAt;
			}
			function releaseLease(handle) {
				const key = leaseKey(handle.sessionId, handle.scope);
				const record = leases.get(key);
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
				const owner = ownerOf(service);
				const sessionId = input.sessionId;
				const key = leaseKey(sessionId, scope);
				const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 120) : "";
				const existing = purgeLease(key);
				if (existing && existing.owner !== owner) {
					const error = new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.9924d62b", { p0: scope, p1: existing.owner }) : ("这一局已有插件占用 " + scope + "：" + existing.owner)));
					error.code = "TAVERN_PLUGIN_LEASED";
					error.sessionId = sessionId;
					error.scope = scope;
					error.holder = existing.owner;
					error.expiresAt = existing.expiresAt;
					throw error;
				}
				const now = Date.now();
				const record = existing || { leaseId: "", sessionId: sessionId, scope: scope, owner: owner, reason: "", expiresAt: 0, timer: null };
				if (!record.leaseId) record.leaseId = "lease-" + now.toString(36) + "-" + Math.random().toString(36).slice(2, 8);
				record.reason = reason;
				record.expiresAt = now + ttl;
				armLeaseTimer(key, record, ttl);
				leases.set(key, record);
				const handle = {
					leaseId: record.leaseId,
					sessionId: sessionId,
					scope: scope,
					holder: owner,
					reason: reason,
					expiresAt: record.expiresAt,
					renew: function (nextTtl) { return renewLease(handle, nextTtl); },
					release: function () { return releaseLease(handle); },
					active: function () { return readLease(sessionId, scope); }
				};
				notifyLease(key, leaseSnapshotOf(record), existing ? "renewed" : "acquired");
				owned(service, function () { return function () { releaseLease(handle); }; }, "tavernUi.acquireLease()");
				return handle;
			}

			const service = {
				ctx: undefined,
				apiVersion: 15,
				capabilities: Object.freeze({ workbenchTaskRenderer: 1, statusSectionPlacement: 1 }),
				// Tavern's own controls (apiVersion 9+, extended in UI Architecture Phase 3), so a plugin's UI looks and behaves
				// like Tavern's without copying CSS: Slider, Segmented, Switch, SearchBox, Icon, Spinner, EmptyState,
				// DecisionModelField, plus canonical Button, Badge, Tabs, FieldRow, Section and placeFloating.
				get components() {
					return Object.freeze({
						Slider: Slider,
						Segmented: Segmented,
						Switch: Switch,
						SearchBox: SearchBox,
						Icon: Icon,
						Spinner: Spinner,
						EmptyState: EmptyState,
						DecisionModelField: DecisionModelField,
						Button: DshButton,
						Badge: DshBadge,
						Tabs: DshTabs,
						FieldRow: DshFieldRow,
						Section: DshSection,
						placeFloating: placeFloating,
					});
				},
				// A small tool in a game's header (apiVersion 9), beside the music player: render({ gameId, menu }) returns
				// React; on a phone the header folds into the ⋯ menu, where render runs with menu: true and draws a menu row.
				registerHeaderTool(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.d82db85c") ?? "registerHeaderTool 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.86587fe8") ?? "registerHeaderTool 需要 render 函数"));
					const owner = ownerOf(this), entry = { key: owner + ":" + input.id, owner: owner, render: input.render };
					return owned(this, function () {
						if (headerTools.some(function (tool) { return tool.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.6afd62af", { p0: input.id }) : ("顶栏工具 " + input.id + " 已注册")));
						return addTo(headerTools, entry);
					}, "tavernUi.registerHeaderTool()");
				},
				// The story read aloud (apiVersion 9), the stage's own reading (story-reading.js): readingUnits lists every
				// finished reply as units { key, row, floor, n, para, kind: 'line' | 'narration', text, speaker }; playReading
				// says one in Tavern's voice player and resolves when it ends ({ ended }), is stopped ({ stopped }) or cannot be
				// said ({ error }); options { voice, lines: 'figure' | 'reader', volume, rate }. holdVoice() keeps the stage and the
				// bubbles from voicing until its release (or the plugin unloads).
				readingUnits(gameId) { return tavernReading.units(gameId); },
				readingVoices() { return tavernReading.voices(); },
				prepareReading(gameId, key, options) { return tavernReading.prepare(gameId, key, options); },
				playReading(gameId, key, options) { return tavernReading.play(gameId, key, options); },
				pauseReading() { return tavernReading.pause(); },
				resumeReading() { return tavernReading.resume(); },
				stopReading() { tavernReading.stop(); },
				tuneReading(options) { tavernReading.tune(options); },
				holdVoice() { return owned(this, function () { return voiceChannel.hold(); }, "tavernUi.holdVoice()"); },
				registerMediaRenderer(kind, render) {
					if (typeof kind !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,63}$/.test(kind)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.586645c0") ?? "只能为插件自定义的 <插件名>/<类型> 注册显示方式"));
					if (typeof render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.7a5a3bb1") ?? "registerMediaRenderer 需要 render 函数"));
					const entry = { owner: ownerOf(this), render: render };
					return owned(this, function () {
						mediaRenderers.set(kind, entry);
						changed();
						return function () { if (mediaRenderers.get(kind) === entry) { mediaRenderers.delete(kind); changed(); } };
					}, "tavernUi.registerMediaRenderer()");
				},
				registerTextMarker(input) {
					if (!input || !(input.pattern instanceof RegExp)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.a58209a4") ?? "registerTextMarker 需要正则 pattern"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.f20bbe54") ?? "registerTextMarker 需要 render 函数"));
					const entry = { owner: ownerOf(this), pattern: input.pattern, render: input.render };
					return owned(this, function () { return addTo(markers, entry); }, "tavernUi.registerTextMarker()");
				},
				registerMessageAction(input) {
					const entry = Object.assign({ owner: ownerOf(this) }, action(input, "registerMessageAction"));
					return owned(this, function () { return addTo(messageActions, entry); }, "tavernUi.registerMessageAction()");
				},
				registerComposerAction(input) {
					const entry = Object.assign({ owner: ownerOf(this) }, action(input, "registerComposerAction"));
					return owned(this, function () { return addTo(composerActions, entry); }, "tavernUi.registerComposerAction()");
				},
				// presentation 'stage': the game borrows the stage (stageLeases) while a stage consumer is
				// attached for the session; otherwise the view behaves exactly like presentation 'page'.
				registerGameModeView(input) {
					if (!input || !/^[a-z][a-z0-9._-]{0,63}$/.test(input.name) || typeof input.render !== 'function') throw new Error((globalThis.__dshTavernT?.("pluginExtensions.5950da22") ?? "玩法界面需要 name 和 render"));
					const stage = input.presentation === 'stage' ? input.stage : null;
					if (input.presentation === 'stage' && (!stage || typeof stage.scene !== 'function' || (stage.hud !== undefined && typeof stage.hud !== 'function'))) throw new Error((globalThis.__dshTavernT?.("pluginExtensions.0e67edba") ?? "舞台玩法界面需要 stage.scene 函数（stage.hud 可选，须为函数）"));
					const owner = ownerOf(this), key = owner + ':' + input.name, capabilities = pluginCapabilities(this);
					return owned(this, function () {
						if (gameModeViews.has(key)) throw new Error((globalThis.__dshTavernT?.("pluginExtensions.19910c0e") ?? "玩法界面已注册"));
						gameModeViews.set(key, { owner: owner, capabilities, render: input.render, page: input.presentation === 'page' || !!stage, stage: stage ? { scene: stage.scene, hud: stage.hud || null } : null, lobby: typeof input.lobby === 'function' ? input.lobby : null }); changed();
						return function () { gameModeViews.delete(key); changed(); };
					}, 'tavernUi.registerGameModeView()');
				},
				// Call a host handler registered with tavern.handle(name, handler); JSON in, JSON out.
				callHost(name, args) {
					if (typeof name !== "string" || !name) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.8e109776") ?? "callHost 需要处理函数的名字")));
					return rpc("callPluginHandler", { name: name, args: args === undefined ? {} : args }).then(function (reply) { return reply ? reply.result : null; });
				},
				// An image plugin drives Tavern's own illustration UI (apiVersion 5): the 配图 button on each
				// turn and the card around its pictures. Tavern shows a button only for a handler given.
				registerIllustrator(input) {
					if (!input || !Array.isArray(input.kinds) || !input.kinds.length || input.kinds.some(function (kind) { return typeof kind !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,63}$/.test(kind); })) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.ecad825c") ?? "registerIllustrator 需要 kinds：插件自己的 <插件名>/<类型> 列表"));
					const handlers = {};
					["draw", "redraw", "revise", "editPrompt", "add", "cancel", "action", "setAutomatic"].forEach(function (name) {
						if (input[name] === undefined) return;
						if (typeof input[name] !== "function") throw new TypeError((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.87dd20af", { p0: name }) : ("registerIllustrator 的 " + name + " 必须是函数")));
						handlers[name] = input[name];
					});
					const entry = Object.assign({ owner: ownerOf(this), kinds: input.kinds.slice() }, handlers);
					return owned(this, function () { return addTo(illustrators, entry); }, "tavernUi.registerIllustrator()");
				},
				// Pictures Tavern itself drew before image plugins (apiVersion 4). Those old pictures
				// are no longer kept, so the list is always empty; the method stays for plugins that call it.
				listIllustrations() {
					return Promise.resolve([]);
				},
				getCurrentGameId() {
					return tavernMainSessionId(host?.sessions);
				},
				// Names and card paths of the given games; deleted games are left out.
				getGames(gameIds) {
					return rpc("gameTitles", { gameIds: Array.isArray(gameIds) ? gameIds : [] }).then(function (reply) { return (reply && reply.games) || {}; });
				},
				// The plugin's own data, not tied to a game; the same copy its host side reads (tavern.readPluginData).
				getPluginDataLimits() {
					const owner = ownerOf(this);
					return rpc("pluginData", { plugin: owner, op: "limits" });
				},
				readPluginData() {
					let owner;
					try { owner = ownerOf(this); } catch (error) { return Promise.reject(error); }
					return rpc("pluginData", { plugin: owner, op: "read" }).then(function (reply) { return reply ? reply.data : null; });
				},
				savePluginData(data) {
					let owner;
					try { owner = ownerOf(this); } catch (error) { return Promise.reject(error); }
					if (data === undefined) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.cba6cdd4") ?? "savePluginData 需要 data；要清除请传 null")));
					return rpc("pluginData", { plugin: owner, op: "save", data: data }).then(function () {});
				},
				// A plugin page for the game open beside it (apiVersion 2).
				registerVariableReceiptSummary(summarize) {
					if (typeof summarize !== "function") throw new TypeError("registerVariableReceiptSummary requires a function");
					const entry = { owner: ownerOf(this), summarize };
					return owned(this, () => addTo(variableReceiptSummaries, entry), "tavernUi.registerVariableReceiptSummary()");
				},
				registerPanel(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.c30cfbaf") ?? "registerPanel 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 40) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.328318da") ?? "registerPanel 需要 1–40 字的 title"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.7e4b853a") ?? "registerPanel 需要 render 函数"));
					const stage = input.stage === true;
					if (input.stageSize !== undefined && input.stageSize !== "window" && input.stageSize !== "full") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.36973a12") ?? "registerPanel 的 stageSize 只能是 window 或 full"));
					if (input.stageOnly !== undefined && typeof input.stageOnly !== "boolean") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.45fe7a41") ?? "registerPanel 的 stageOnly 必须是布尔值"));
					if (!stage && (input.stageOnly !== undefined || input.stageSize !== undefined)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.31d6b5e5") ?? "registerPanel 的 stageOnly 和 stageSize 需要 stage: true"));
					if (input.stageReader !== undefined && typeof input.stageReader !== "boolean") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.d0e55013") ?? "registerPanel 的 stageReader 必须是布尔值"));
					const stageReader = input.stageReader === true;
					if (stageReader && (!stage || input.stageSize !== "full")) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.35dea893") ?? "registerPanel 的 stageReader 需要全屏舞台面板"));
					// roundAction({ gameId, turn }) → { label, run } | null (or a Promise of it): the stage's button beside a read round's choices.
					if (input.roundAction !== undefined && typeof input.roundAction !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.d753c1a5") ?? "registerPanel 的 roundAction 必须是函数"));
					if (!stage && input.roundAction !== undefined) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.4ed04b2c") ?? "registerPanel 的 roundAction 需要 stage: true"));
					// icon: 可选，支持自定义渲染函数 (size) => ReactElement 或 24×24 SVG path 字符串。
					if (input.icon !== undefined && typeof input.icon !== "function" && (typeof input.icon !== "string" || !input.icon.trim() || input.icon.length > 4096)) {
						throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.bfb7f5ac") ?? "registerPanel 的 icon 必须是函数或非空 SVG path 字符串"));
					}
					const owner = ownerOf(this);
					const tabId = "tavern-plugin:" + owner + ":" + input.id;
					const render = input.render, title = input.title.trim(), capabilities = pluginCapabilities(this);
					const isWhiteGlovePanel = input.id === "white-glove" && (owner === "dsh-tavern-pure-writer" || owner === "dsh-tavern-white-glove");
					function WhiteGloveGlobalDefaultPanel({ visible }) {
						const [enabled, setEnabled] = React.useState(null);
						const [saving, setSaving] = React.useState(false);
						const [error, setError] = React.useState("");
						React.useEffect(function () {
							if (!visible) return;
							let active = true;
							function load() {
								setError("");
								rpc("getTavernSettings").then(function (result) {
									if (active) setEnabled(result?.settings?.defaultPlaySettings?.whiteGloveEnabled === true);
								}, function (failure) {
									if (active) setError(String(failure && failure.message || failure));
								});
							}
							load();
							window.addEventListener("dsh-tavern-settings-changed", load);
							return function () { active = false; window.removeEventListener("dsh-tavern-settings-changed", load); };
						}, [visible]);
						async function toggle(checked) {
							setSaving(true);
							setError("");
							try {
								const result = await rpc("updateTavernSettings", { patch: { defaultPlaySettings: { whiteGloveEnabled: checked } } });
								setEnabled(result?.settings?.defaultPlaySettings?.whiteGloveEnabled === true);
								window.dispatchEvent(new CustomEvent("dsh-tavern-settings-changed"));
							} catch (failure) {
								setError(String(failure && failure.message || failure));
							} finally {
								setSaving(false);
							}
						}
						return React.createElement("div", { className: "dsh-local-settings dsh-white-glove-global-default" },
							React.createElement("div", { className: "dsh-local-section" },
								React.createElement("label", { className: "dsh-tavern-background-task" }, "默认开启白手套（新对局生效）",
									React.createElement(Switch, {
										bare: true,
										label: "默认开启白手套（新对局生效）",
										checked: enabled === true,
										disabled: enabled === null || saving,
										onChange: toggle
									})),
								error ? React.createElement("p", { role: "alert", className: "dsh-local-warning" }, error) : null));
					}
					const sidebar = input.stageOnly !== true, openPanel = service.openPanel.bind(this);
					const stageSize = input.stageSize ?? "window", roundAction = input.roundAction || null;
					const customIcon = input.icon;
					function resolvePanelIcon() {
						if (typeof customIcon === "function") {
							return function (size) { return customIcon(size || 16); };
						}
						const path = typeof customIcon === "string"
							? customIcon.trim()
							: (typeof builtinPluginIconPath === "function" ? builtinPluginIconPath(owner, input.id) : "");
						if (path) {
							return function (size) {
								if (typeof tabPathIcon === "function") return tabPathIcon(path, size);
								const px = size || 16;
								return React.createElement("svg", { viewBox: "0 0 24 24", width: px, height: px, fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
									React.createElement("path", { d: path }));
							};
						}
						const PluginIcon = DshUi && (DshUi.IconCordisPluginOutlineRegular || DshUi.IconCordisPluginOutline14);
						return PluginIcon ? function (size) { return React.createElement(PluginIcon, { size: size || 16, width: size || 16, height: size || 16 }); } : null;
					}
					return owned(this, function () {
						if (panels.has(tabId)) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.a9b4cff6", { p0: input.id }) : ("面板 " + input.id + " 已注册")));
						if (sidebar && typeof host?.betterSidebar?.registerTab !== "function") throw new Error((globalThis.__dshTavernT?.("pluginExtensions.22736ff5") ?? "当前界面没有侧栏，无法注册插件面板"));
						const panelIcon = resolvePanelIcon();
						const regTab = typeof registerTab === "function" ? registerTab : (svc, desc) => svc.registerTab(desc);
						const dispose = sidebar ? regTab(host.betterSidebar, { id: tabId, title: title, order: 60, single: true, keepMounted: input.keepMounted === true,
							...(panelIcon ? { icon: panelIcon } : {}),
							component: function (props) {
								const gameId = props.scope && props.scope.sessionId || "";
								const available = React.useMemo(() => Object.freeze({...capabilities, navigation: Object.freeze({
									openSidebarPanel: (id, meta) => openPanel(id, gameId, meta)
								})}), [gameId]);
								const scopes = typeof useTavernCardPluginScopes === "function" ? useTavernCardPluginScopes() : undefined;
								if (typeof React.useSyncExternalStore === "function" && typeof React.useCallback === "function" && typeof liveTavernView !== "undefined" && liveTavernView && typeof liveTavernView.subscribe === "function") {
									const subscribeCard = React.useCallback(function (notify) {
										if (!gameId) return function () {};
										return liveTavernView.subscribe(gameId, notify, [["card"]], { deferLoad: true });
									}, [gameId]);
									const getCardPath = React.useCallback(function () {
										if (!gameId) return "";
										const snapshot = liveTavernView.getSnapshot(gameId);
										return snapshot && snapshot.view && snapshot.view.card ? snapshot.view.card.path || "" : "";
									}, [gameId]);
									React.useSyncExternalStore(subscribeCard, getCardPath, getCardPath);
								}
								const surface = gameId && typeof tavernCardPluginScopes !== "undefined" && tavernCardPluginScopes.surface?.(gameId, owner);
								if (surface?.Wait) return React.createElement(React.Suspense, { key: gameId, fallback: null }, React.createElement(surface.Wait));
								if (gameId && scopes === null) return null;
								if (gameId && !tavernPluginAllowed(owner, gameId)) return React.createElement("p", { className: "dsh-tavern-plugin-panel-empty" }, (globalThis.__dshTavernT?.("pluginExtensions.9fe7f492") ?? "这是另一张人物卡的插件面板。"));
								const panelBody = gameId
									? React.createElement(render, { gameId: gameId, visible: props.visible !== false, capabilities: available })
									: React.createElement("p", { className: "dsh-tavern-plugin-panel-empty" }, (globalThis.__dshTavernT?.("pluginExtensions.fa049e77") ?? "请先打开一局游戏。"));
								const content = React.createElement(tavernPluginBoundary(), { owner: owner, fallback: React.createElement("p", { className: "dsh-tavern-plugin-panel-error" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.4f5758e1", { p0: owner }) : ("插件 " + owner + " 的面板出错了"))) },
									isWhiteGlovePanel
										? React.createElement("div", { className: "dsh-white-glove-panel-shell" }, React.createElement(WhiteGloveGlobalDefaultPanel, { visible: props.visible !== false }), panelBody)
										: panelBody);
								return surface ? React.createElement(React.Suspense, { key: gameId, fallback: null },
									React.createElement("div", { key: surface.key, "data-plugin-draft": "", style: { display: "contents" } }, content)) : content;
							} }) : null;
						panels.set(tabId, { owner, title, render, capabilities, sidebar, stage, stageSize, stageReader, roundAction, registration: version });
						changed();
						return function () { if (typeof dispose === "function") dispose(); panels.delete(tabId); changed(); };
					}, "tavernUi.registerPanel()");
				},
				// URL of a file in the plugin folder's assets/ (images, maps, sounds, fonts).
				assetUrl(file) {
					return tavernPluginAssetUrl(ownerOf(this), file);
				},
				resolvePackAssets(refs) {
					return rpc("pluginPackAsset", { plugin: ownerOf(this), op: "resolve", refs }).then(reply => reply.refs);
				},
				// URL of a file in a 其他 (other) entry - a folder - of an asset pack this plugin's card binds (apiVersion 12):
				// ref { packId, assetId, path }, path relative inside the folder (battle/enemy-x.png).
				// Resolves to a same-origin URL, or to null when the host finds no such file; the host's reason is
				// logged to the console once per plugin and reference.
				packAssetUrl(ref) {
					const owner = ownerOf(this);
					return rpc("pluginPackAsset", { plugin: owner, ref: ref }).then(function (reply) { return reply || {}; }, function (error) { return { reason: String(error && error.message || error) }; }).then(function (reply) {
						if (typeof reply.url === "string") return reply.url;
						let key;
						try { key = owner + "\u0000" + JSON.stringify(ref); } catch (_) { key = owner + "\u0000" + String(ref); }
						if (!packAssetMisses.has(key)) { packAssetMisses.add(key); console.warn("[tavernUi.packAssetUrl] " + owner + ": " + reply.reason, ref); }
						return null;
					});
				},
				notifyResourceChanges(kinds) {
					if (!Array.isArray(kinds) || kinds.some(kind => kind !== "cards" && kind !== "worldbooks")) {
						throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.14812771") ?? "notifyResourceChanges 当前只支持 cards 和 worldbooks"));
					}
					notifyTavernDataChanged(kinds, "plugin:" + ownerOf(this));
				},
				// Where a game stands now (apiVersion 2): latest turn and whether a reply or settlement runs.
				getTurnState(gameId) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.6d13be2a") ?? "getTurnState 需要 gameId")));
					return rpc("pluginTurnState", {}, gameId).then(function (reply) { return reply ? reply.state : null; });
				},
				// Calls listener with the state now and after every change, while that game is open here.
				watchTurnState(gameId, listener) {
					if (typeof gameId !== "string" || !gameId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.75ac571b") ?? "watchTurnState 需要 gameId"));
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.0694e2e9") ?? "watchTurnState 需要 listener 函数"));
					const owner = ownerOf(this), getTurnState = service.getTurnState;
					return owned(this, function () {
						let disposed = false, queued = false, last = "", running, generation = 0;
						function refresh() {
							if (queued || disposed) return;
							queued = true;
							const request = ++generation;
							Promise.resolve().then(function () { queued = false; return disposed ? null : getTurnState(gameId); }).then(function (state) {
								const text = JSON.stringify(state);
								if (disposed || request !== generation || !state || text === last) return;
								last = text;
								try { listener(state); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {} }
							}, function () {});
						}
						const list = host && host.sessions && host.sessions.list;
						// The session list changes while text streams; only a start or stop of this game matters.
						const stopSessions = list && typeof list.subscribe === "function" ? list.subscribe(function () {
							const next = list.getSnapshot().byId[gameId]?.running === true;
							if (next !== running) { running = next; refresh(); }
						}) : function () {};
						const stopView = liveTavernView.subscribe(gameId, refresh, [["latestAssistantTurn"], ["activity"], ["settlementTurn"], ["settleStatus"]], { deferLoad: true });
						return function () { disposed = true; stopView(); if (typeof stopSessions === "function") stopSessions(); };
					}, "tavernUi.watchTurnState()");
				},
				// The latest assistant reply of the game open here (apiVersion 6), card workbench
				// included: the text (streamed while it is written), the running tool, and the
				// card this turn saved. Calls listener with the state now, then after each change.
				watchReply(sessionId, listener) {
					if (typeof sessionId !== "string" || !sessionId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.44f08fb1") ?? "watchReply 需要 sessionId"));
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.66bd883d") ?? "watchReply 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, function () {
						let disposed = false;
						const entry = {
							owner: owner,
							listener: function (state) {
								if (disposed) return;
								entry.last = state;
								try { listener(state); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {} }
							}
						};
						let entries = replySubscribers.get(sessionId);
						if (!entries) { entries = new Set(); replySubscribers.set(sessionId, entries); }
						entries.add(entry);
						if (tavernPluginAllowed(owner, sessionId)) entry.listener(replySnapshot(sessionId));
						return function () {
							disposed = true;
							const current = replySubscribers.get(sessionId);
							if (!current) return;
							current.delete(entry);
							if (!current.size) replySubscribers.delete(sessionId);
						};
					}, "tavernUi.watchReply()");
				},
				// What this game is doing now (apiVersion 7): idle / thinking / working /
				// waiting / success / error, the turn, the running tool and the error. Calls
				// listener with the current status, then after each change. Success lasts
				// WORK_STATUS_SUCCESS_MS after a busy turn settles, then falls back to idle.
				watchWorkStatus(sessionId, listener) {
					if (typeof sessionId !== "string" || !sessionId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.dc163730") ?? "watchWorkStatus 需要 sessionId"));
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.3c4ba15d") ?? "watchWorkStatus 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, function () {
						let disposed = false;
						const entry = {
							owner: owner,
							listener: function (state) {
								if (disposed) return;
								entry.last = state;
								try { listener(state); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8af9cca7", { p0: owner }) : ("插件 " + owner + " 的工作状态回调")), error); } catch (_) {} }
							}
						};
						const record = ensureWorkStatusRecord(sessionId);
						record.listeners.add(entry);
						if (tavernPluginAllowed(owner, sessionId)) entry.listener(record.state);
						return function () {
							disposed = true;
							record.listeners.delete(entry);
							if (!record.listeners.size) dropWorkStatusRecord(record);
						};
					}, "tavernUi.watchWorkStatus()");
				},
				// The status right now, without subscribing (apiVersion 7). A session nobody
				// watches yet gets a fresh read; success needs the busy→idle edge only
				// watchWorkStatus can see.
				getWorkStatus(sessionId) {
					if (typeof sessionId !== "string" || !sessionId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.a75fb01a") ?? "getWorkStatus 需要 sessionId"));
					const record = workStatusRecords.get(sessionId);
					if (record) return record.state;
					return projectWorkStatus(sessionId, workStatusInput(sessionId), null);
				},
				// What the player does in the games open here (apiVersion 8), for play statistics or a
				// companion that reacts: listener({ type, gameId, turn, at, ...fields }) after the action.
				// Counts and indices only, never story text; returns the unsubscribe function.
				onPlayEvent(listener) {
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.136782d1") ?? "onPlayEvent 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, function () {
						let failures = 0;
						const stop = tavernPlayEvents.subscribe(function (event) {
							if (event.gameId && !tavernPluginAllowed(owner, event.gameId)) return;
							try { listener(event); }
							catch (error) {
								// The report is itself an error event: a listener that keeps throwing is dropped, not looped.
								if (++failures >= 3) stop();
								try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.5d3c0e04", { p0: owner }) : ("插件 " + owner + " 的游玩事件回调")), error); } catch (_) {}
							}
						});
						return stop;
					}, "tavernUi.onPlayEvent()");
				},
				// One holder per (session, scope), with a TTL (apiVersion 7). Scopes are the
				// plugin's own names ("voice", "stage", "composer", …); Tavern enforces who may
				// hold one, plugins cooperate by checking getLease/watchLease before acting.
				acquireLease(input) {
					return acquireLease(this, input);
				},
				getLease(sessionId, scope) {
					if (typeof sessionId !== "string" || !sessionId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.ebca21d7") ?? "getLease 需要 sessionId"));
					return readLease(sessionId, scope);
				},
				// Calls listener with the current holder (or null) and after each change:
				// acquired / renewed / released / expired. Returning a function releases the lease.
				watchLease(sessionId, scope, listener) {
					if (typeof sessionId !== "string" || !sessionId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.b73fbad7") ?? "watchLease 需要 sessionId"));
					const normalized = normalizeLeaseScope(scope);
					if (!normalized) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.80311a8b") ?? "watchLease 的 scope 只能用小写字母、数字、点、下划线和连字符，并以字母开头"));
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.5e136ed4") ?? "watchLease 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, function () {
						const key = leaseKey(sessionId, normalized);
						const entry = { owner: owner, sessionId: sessionId, listener: listener };
						const current = leaseSnapshotOf(purgeLease(key));
						leaseWatcherSet(key).add(entry);
						if (tavernPluginAllowed(owner, sessionId)) {
							try { listener(current, "current"); }
							catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.432528c1", { p0: owner }) : ("插件 " + owner + " 的占用锁回调")), error); } catch (_) {} }
						}
						return function () {
							const set = leaseWatchers.get(key);
							if (!set) return;
							entry.waiting?.cancel();
							set.delete(entry);
							if (!set.size) leaseWatchers.delete(key);
						};
					}, "tavernUi.watchLease()");
				},
				// Fold a finished reply in the main area into one line (apiVersion 6). present() runs
				// while the message is drawn, must be synchronous, and returns null to keep the
				// original message. The first registered presenter that answers wins; a presenter
				// that throws three times is skipped for that session.
				registerReplyPresenter(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.1c8ceada") ?? "registerReplyPresenter 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.present !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.b00ba092") ?? "registerReplyPresenter 需要 present 函数"));
					const owner = ownerOf(this);
					const entry = { key: owner + ":" + input.id, owner: owner, modes: modesOf(input.modes, "registerReplyPresenter"), present: input.present };
					return owned(this, function () {
						if (replyPresenters.some(function (presenter) { return presenter.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8e86a44e", { p0: input.id }) : ("回复呈现器 " + input.id + " 已注册")));
						const dispose = addTo(replyPresenters, entry);
						return function () {
							dispose();
							for (const key of Array.from(replyPresenterFailures.keys())) if (key.indexOf(entry.owner + ":") === 0) replyPresenterFailures.delete(key);
							for (const key of Array.from(replyPresenterDisabled)) if (key.indexOf(entry.owner + ":") === 0) replyPresenterDisabled.delete(key);
						};
					}, "tavernUi.registerReplyPresenter()");
				},
				// A block of the plugin's own above the input box (apiVersion 6), for card-workbench
				// guides: the pet, its bubble and its option buttons live here. Only one slot per
				// session; render returns React.
				registerComposerSlot(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.31542b01") ?? "registerComposerSlot 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.62ed5c16") ?? "registerComposerSlot 需要 render 函数"));
					const owner = ownerOf(this);
					const entry = { registration: version, key: owner + ":" + input.id, owner: owner, modes: modesOf(input.modes, "registerComposerSlot"), render: input.render };
					return owned(this, function () {
						if (composerSlots.some(function (slot) { return slot.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.7bc6f12c", { p0: input.id }) : ("输入框停靠区 " + input.id + " 已注册")));
						return addTo(composerSlots, entry);
					}, "tavernUi.registerComposerSlot()");
				},
				// An icon-sized tool in the composer's trailing control row (apiVersion 10), next
				// to the model seat and the submit action: render({ sessionId, busy, gameId }) returns
				// React. Keep it to a glyph — the host row is one compact line and hides itself while
				// the activity panel is expanded — and put the words in title/aria-label.
				registerComposerTool(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.dfc4c18c") ?? "registerComposerTool 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.887c6eff") ?? "registerComposerTool 需要 render 函数"));
					const owner = ownerOf(this);
					const entry = { registration: version, key: owner + ":" + input.id, owner: owner, modes: modesOf(input.modes, "registerComposerTool"), render: input.render };
					return owned(this, function () {
						if (composerTools.some(function (tool) { return tool.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.4580acaf", { p0: input.id }) : ("输入栏工具 " + input.id + " 已注册")));
						return addTo(composerTools, entry);
					}, "tavernUi.registerComposerTool()");
				},
				// What the stage shows (apiVersion 2): the latest turns with their dialogue annotations, and the card's characters.
				getStage(gameId, options) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.6e18a850") ?? "getStage 需要 gameId")));
					const count = options && Number(options.count) || 5;
					return rpc("castStage", { count: count }, gameId).then(tavernStagePublicData);
				},
				// Calls listener with the stage now and after each new turn, annotation or material change, while that game is open here.
				watchStage(gameId, listener) {
					if (typeof gameId !== "string" || !gameId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.76be5553") ?? "watchStage 需要 gameId"));
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.6439e8da") ?? "watchStage 需要 listener 函数"));
					const owner = ownerOf(this), getStage = service.getStage;
					return owned(this, function () {
						let disposed = false, queued = false, last = "", generation = 0;
						function refresh() {
							if (queued || disposed) return;
							queued = true;
							const request = ++generation;
							Promise.resolve().then(function () { queued = false; return disposed ? null : getStage(gameId); }).then(function (stage) {
								const text = JSON.stringify(stage);
								if (disposed || request !== generation || !stage || text === last) return;
								last = text;
								try { listener(stage); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {} }
							}, function () {});
						}
						let stopCast = function () {};
						try { if (tavernSessionSignals && typeof tavernSessionSignals.subscribe === "function") stopCast = tavernSessionSignals.subscribe(gameId, "cast", refresh); } catch (_) {}
						const stopView = liveTavernView.subscribe(gameId, refresh, [["settlementTurn"], ["updatedAt"]]);
						refresh();
						return function () { disposed = true; stopView(); stopCast(); };
					}, "tavernUi.watchStage()");
				},
				// Retired with the old stage (#424): Tavern now draws the stage itself from the card's 素材包 and
				// the director; a plugin can no longer replace its scene. Says so once per plugin in the developer
				// console instead of registering a view nothing would show, and raises no player-facing error: the
				// call usually comes from a plugin still being developed, which would toast on every reload.
				// Never throws: a throw while a plugin applies fails the whole page's boot, not just that plugin.
				registerStageView() {
					const owner = ownerOf(this);
					if (!stageViewWarnedOwners.has(owner)) {
						stageViewWarnedOwners.add(owner);
						console.warn("dsh-tavern: 插件 " + owner + " 调用了已停用的 registerStageView：舞台改由 Tavern 按人物卡绑定的素材包绘制，这个舞台视图不会显示。请给人物卡绑定素材包并打开对话气泡，改用 Tavern 的舞台。");
					}
					return function () {};
				},
				// This plugin's own settings in a game (declared on the host side with tavern.gameSettings):
				// { key: value }, or null when it declared none or is off in that game.
				getGameSettings(gameId) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.b7ef877c") ?? "getGameSettings 需要 gameId")));
					return rpc("pluginGameSettings", { plugin: ownerOf(this) }, gameId).then(function (reply) { return reply ? reply.values : null; });
				},
				// Calls listener with the values now and after each change the player makes in 本局设置.
				watchGameSettings(gameId, listener) {
					if (typeof gameId !== "string" || !gameId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.4b0895ec") ?? "watchGameSettings 需要 gameId"));
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.52a7a1e3") ?? "watchGameSettings 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, function () {
						let disposed = false, generation = 0, last = "";
						function refresh() {
							const request = ++generation;
							rpc("pluginGameSettings", { plugin: owner }, gameId).then(function (reply) {
								const values = reply ? reply.values : null, text = JSON.stringify(values);
								if (disposed || request !== generation || text === last) return;
								last = text;
								try { listener(values); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {} }
							}, function () {});
						}
						let stop = function () {};
						try { if (tavernSessionSignals && typeof tavernSessionSignals.subscribe === "function") stop = tavernSessionSignals.subscribe(gameId, "plugin-settings", refresh); } catch (_) {}
						refresh();
						return function () { disposed = true; stop(); };
					}, "tavernUi.watchGameSettings()");
				},
				// Calls listener with the state this plugin's host side published (tavern.publishState) now and after each publish.
				watchState(gameId, name, listener) {
					if (typeof gameId !== "string" || !gameId) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.cd358270") ?? "watchState 需要 gameId"));
					if (typeof name !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.e2c726e6") ?? "watchState 的 name 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof listener !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.cd4c7310") ?? "watchState 需要 listener 函数"));
					const owner = ownerOf(this);
					return owned(this, function () {
						let disposed = false, generation = 0, last;
						function refresh() {
							const request = ++generation;
							rpc("pluginState", { plugin: owner, name: name }, gameId).then(function (reply) {
								const data = reply ? reply.data : null, text = JSON.stringify(data);
								if (disposed || request !== generation || text === last) return;
								last = text;
								try { listener(data); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {} }
							}, function () {});
						}
						let stop = function () {};
						try { if (tavernSessionSignals && typeof tavernSessionSignals.subscribe === "function") stop = tavernSessionSignals.subscribe(gameId, "plugin-state:" + owner + ":" + name, refresh); } catch (_) {}
						refresh();
						return function () { disposed = true; stop(); };
					}, "tavernUi.watchState()");
				},
				// The asset packs this game's card carries (apiVersion 2): { id, title, format, contentHash, baseUrl }.
				getCardPacks(gameId) {
					if (typeof gameId !== "string" || !gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.fed988f9") ?? "getCardPacks 需要 gameId")));
					return rpc("cardPacks", {}, gameId).then(function (reply) { return reply ? reply.packs || [] : []; });
				},
				// Say a line in its character's voice through the voice service (apiVersion 2; optional voice and throwOnError in apiVersion 13);
				// resolves true when it was heard to the end. A new line stops the one being said.
				speak(input) {
					if (!input || typeof input.gameId !== "string" || !input.gameId) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.89e9bd2a") ?? "speak 需要 gameId")));
					if (typeof input.text !== "string" || !input.text.trim()) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.1d0f591e") ?? "speak 需要 text")));
					let voice;
					if (input.voice !== undefined && input.voice !== null) {
						if (typeof input.voice !== "object") return Promise.reject(new TypeError("speak 的 voice 必须是对象"));
						if (typeof input.voice.browser === "string") {
							voice = { browser: input.voice.browser };
						} else if (input.voice.figure && typeof input.voice.figure === "object"
							&& typeof input.voice.figure.packId === "string" && input.voice.figure.packId.trim()
							&& typeof input.voice.figure.figureId === "string" && input.voice.figure.figureId.trim()) {
							voice = { figure: { packId: input.voice.figure.packId.trim(), figureId: input.voice.figure.figureId.trim() } };
						} else {
							return Promise.reject(new TypeError("speak 的 voice 需要 figure({ packId, figureId }) 或 browser"));
						}
					}
					return tavernSpeech.speak({ sessionId: input.gameId, speaker: typeof input.speaker === "string" ? input.speaker : "", text: input.text, emotion: input.emotion, narration: input.narration === true, ...(voice ? { voice } : {}), throwOnError: input.throwOnError === true });
				},
				stopSpeech() { tavernSpeech.stop(); },
				// Background music (apiVersion 2): one looping track; the same url keeps playing, a new one
				// fades in, an empty one stops. The player's music switch decides whether it is heard.
				playMusic(input) {
					const url = typeof input === "string" ? input : input && typeof input.url === "string" ? input.url : "";
					tavernMusic.play(url, typeof input === "object" && input ? { title: input.title, volume: input.volume } : null);
				},
				stopMusic() { tavernMusic.stop(); },
				// Put text in the game's input box without sending it.
				setInput(input) {
					const composer = composerFor(input, "setInput");
					composer.input.setDraft(composer.text);
				},
				stageAction(input) {
					const { gameId } = input || {};
					const composer = composerFor({ gameId, text: "" }, "stageAction");
					const owner = ownerOf(this);
					if (tavernMainSessionId(host.sessions) !== gameId || !tavernPluginAllowed(owner, gameId)) {
						throw new Error("请先打开这局游戏再加入待发行动。");
					}
					return tavernPlayerActionDrafts.stage(gameId, composer.input, owner, input);
				},
				async submitAction(input) {
					const { gameId, name, payload, requestId } = input || {};
					composerFor({ gameId, text: "" }, "submitAction");
					return rpc("submitPlayerAction", { plugin: ownerOf(this), name, payload, requestId }, gameId);
				},
				// Send text as the player's input; queued behind a reply already being written.
				submitInput(input) {
					let composer;
					try { composer = composerFor(input, "submitInput"); } catch (error) { return Promise.reject(error); }
					if (!composer.text.trim()) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.4169dced") ?? "submitInput 的 text 不能为空")));
					composer.input.setDraft(composer.text);
					return Promise.resolve(composer.input.submit("queue")).then(function () { return { submitted: true }; });
				},
				// A layer over the whole page for the plugin's own screen (a battle, a map). Escape closes it
				// unless dismissible is false; it closes by itself when the plugin unloads.
				openOverlay(input) {
					if (!input || typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.8fd20771") ?? "openOverlay 需要 render 函数"));
					if (input.onClose !== undefined && typeof input.onClose !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.f3c2cb3a") ?? "openOverlay 的 onClose 必须是函数"));
					if (typeof document === "undefined") throw new Error((globalThis.__dshTavernT?.("pluginExtensions.68f3d24c") ?? "当前环境没有页面，无法打开插件界面"));
					const owner = ownerOf(this);
					let cleanup = function () {}, dispose = null;
					const handle = { close: function () { if (typeof dispose === "function") dispose(); else cleanup(); } };
					dispose = owned(this, function () {
						const container = document.createElement("div");
						container.className = "dsh-tavern-plugin-overlay";
						container.setAttribute("role", "dialog");
						container.setAttribute("aria-modal", "true");
						document.body.append(container);
						const root = require("react-dom/client").createRoot(container);
						let closed = false;
						function onKey(event) { if (event.key === "Escape" && input.dismissible !== false) { event.stopPropagation(); handle.close(); } }
						document.addEventListener("keydown", onKey, true);
						cleanup = function () {
							if (closed) return;
							closed = true;
							document.removeEventListener("keydown", onKey, true);
							root.unmount();
							container.remove();
							if (input.onClose) try { input.onClose(); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {} }
						};
						const h = React.createElement;
						const fallback = h("div", { className: "dsh-tavern-plugin-overlay-error" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dc3bee3a", { p0: owner }) : ("插件 " + owner + " 的界面出错了")),
							h("button", { type: "button", onClick: handle.close }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")));
						function Screen() { return input.render({ gameId: String(input.gameId || ""), close: handle.close }); }
						root.render(h(tavernPluginBoundary(), { owner: owner, fallback: fallback }, h(Screen)));
						return function () { cleanup(); };
					}, "tavernUi.openOverlay()");
					return handle;
				},
				// Tavern's own large-picture view (apiVersion 11, image-viewer.js): fitted to the window, wheel / pinch zoom,
				// drag to pan, double tap toggles fit ↔ 100 %, Esc / ✕ / backdrop closes. A plugin's picture in the story opens
				// the same view as Tavern's own illustrations instead of a new window (on the Android app that showed native
				// pixels and could not zoom). Returns { close }; the view closes when the plugin unloads.
				openImage(input) {
					const options = typeof input === "string" ? { src: input } : input;
					if (!options || typeof options.src !== "string" || !options.src || options.src.length > 8192) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.84baede4") ?? "openImage 需要图片地址 src"));
					if (options.alt !== undefined && typeof options.alt !== "string") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.18271627") ?? "openImage 的 alt 必须是字符串"));
					if (options.onClose !== undefined && typeof options.onClose !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.93770e06") ?? "openImage 的 onClose 必须是函数"));
					if (typeof document === "undefined") throw new Error((globalThis.__dshTavernT?.("pluginExtensions.f169879a") ?? "当前环境没有页面，无法打开大图"));
					const owner = ownerOf(this);
					let viewer = null, closed = false;
					const handle = { close: function () { if (typeof dispose === "function") dispose(); else finish(); } };
					function finish() { if (viewer) viewer.close(); }
					const dispose = owned(this, function () {
						viewer = openImageViewer({
							src: options.src, alt: options.alt || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"),
							onClose: function () {
								if (closed) return;
								closed = true;
								if (options.onClose) try { options.onClose(); } catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: owner }) : ("插件 " + owner)), error); } catch (_) {} }
							}
						});
						return finish;
					}, "tavernUi.openImage()");
					return handle;
				},
				// A group of the plugin's own on the sidebar start page; tabs not in any group stay under 「插件」 or 「其他」.
				registerStartGroup(input) {
					if (!input || typeof input.title !== "string" || !input.title.trim() || input.title.trim().length > 20) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.2621f12c") ?? "registerStartGroup 需要 1–20 字的 title"));
					if (!Array.isArray(input.tabs) || !input.tabs.length || input.tabs.length > 20 || !input.tabs.every(function (tab) { return typeof tab === "string" && tab.length > 0 && tab.length <= 160; })) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.05f78cc9") ?? "registerStartGroup 的 tabs 需要 1–20 个侧栏页 id"));
					const owner = ownerOf(this);
					// A bare id names the plugin's own registerPanel page; anything with ":" is a sidebar tab id as registered.
					const entry = { owner: owner, title: input.title.trim(), tabs: input.tabs.map(function (tab) { return tab.indexOf(":") >= 0 ? tab : "tavern-plugin:" + owner + ":" + tab; }) };
					return owned(this, function () { return addTo(startGroups, entry); }, "tavernUi.registerStartGroup()");
				},
				// A section of the plugin's own on the game's 酒馆状态 page, before or after Guide.
				registerStatusSection(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.dfe38cd4") ?? "registerStatusSection 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.title !== "string" || !input.title.trim() || input.title.trim().length > 20) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.72bd2821") ?? "registerStatusSection 需要 1–20 字的 title"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.a6b55d76") ?? "registerStatusSection 需要 render 函数"));
					const { placement = "afterGuide" } = input;
					if (placement !== "beforeGuide" && placement !== "afterGuide") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.e3662e8e") ?? "registerStatusSection 的 placement 只支持 beforeGuide 或 afterGuide"));
					const owner = ownerOf(this);
					const entry = { key: owner + ":" + input.id, owner: owner, title: input.title.trim(), placement: placement, render: input.render };
					return owned(this, function () {
						if (statusSections.some(function (section) { return section.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.157c0b7e", { p0: input.id }) : ("状态分节 " + input.id + " 已注册")));
						return addTo(statusSections, entry);
					}, "tavernUi.registerStatusSection()");
				},
				// A page of the plugin's own in the stage's 设置 (CONFIG), after the stage's own tabs; a card's plugin shows it only in that card's games.
				registerStageSettings(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.cbd54028") ?? "registerStageSettings 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.title !== "string" || !input.title.trim() || input.title.trim().length > 12) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.c2c49c1e") ?? "registerStageSettings 需要 1–12 字的 title"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.3719aa5d") ?? "registerStageSettings 需要 render 函数"));
					const owner = ownerOf(this);
					const entry = { key: owner + ":" + input.id, owner: owner, title: input.title.trim(), render: input.render };
					return owned(this, function () {
						if (stageSettings.some(function (page) { return page.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.76378297", { p0: input.id }) : ("舞台设置页 " + input.id + " 已注册")));
						return addTo(stageSettings, entry);
					}, "tavernUi.registerStageSettings()");
				},
				// Another look for a whole turn's story text (bubbles, a script layout): the view gets Tavern's
				// own rendering as children and may wrap it; Tavern's own is used when it fails or returns null.
				registerTurnView(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.1cc5d8a6") ?? "registerTurnView 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.label !== "string" || !input.label.trim() || input.label.trim().length > 20) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.fab76e8a") ?? "registerTurnView 需要 1–20 字的 label"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.7be6dcd3") ?? "registerTurnView 需要 render 函数"));
					if (input.placement !== undefined && input.placement !== "after") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.da060459") ?? "registerTurnView 的 placement 只支持 after"));
					const owner = ownerOf(this);
					const entry = { key: owner + ":" + input.id, owner: owner, label: input.label.trim(), render: input.render, after: input.placement === "after" };
					return owned(this, function () {
						if (turnViews.some(function (view) { return view.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8beda7f4", { p0: input.id }) : ("正文视图 " + input.id + " 已注册")));
						return addTo(turnViews, entry);
					}, "tavernUi.registerTurnView()");
				},
				// Legacy registration API retained so existing plugins can load and dispose safely.
				// Character surfaces now always use Tavern’s shared grid; custom views are not rendered.
				registerCardListView(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.37faeb84") ?? "registerCardListView 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.label !== "string" || !input.label.trim() || input.label.trim().length > 20) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.21d917e0") ?? "registerCardListView 需要 1–20 字的 label"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.9cb80cd1") ?? "registerCardListView 需要 render 函数"));
					const owner = ownerOf(this);
					const entry = { key: owner + ":" + input.id, owner: owner, label: input.label.trim(), render: input.render };
					return owned(this, function () {
						if (cardListViews.some(function (view) { return view.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.4c8ece9b", { p0: input.id }) : ("人物卡列表视图 " + input.id + " 已注册")));
						return addTo(cardListViews, entry);
					}, "tavernUi.registerCardListView()");
				},
				registerWorkbenchTaskRenderer(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError("registerWorkbenchTaskRenderer requires a valid id");
					if (typeof input.render !== "function") throw new TypeError("registerWorkbenchTaskRenderer requires a render function");
					const owner = ownerOf(this);
					const key = owner + ":" + input.id;
					const render = input.render;
					return owned(this, function () {
						if (workbenchTaskRenderers.some(renderer => renderer.key === key)) throw new Error("Workbench task renderer already registered: " + key);
						return addTo(workbenchTaskRenderers, { key, owner, render, registration: version });
					}, "tavernUi.registerWorkbenchTaskRenderer()");
				},
				registerModeLauncher(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.09ae0280") ?? "registerModeLauncher 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.open !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.373a2e0c") ?? "registerModeLauncher 需要 open 函数"));
					const owner = ownerOf(this);
					const task = owner + "/" + input.id;
					const entry = { owner: owner, id: input.id, task: task, open: input.open };
					return owned(this, function () {
						if (modeLaunchers.has(task)) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.1285038e", { p0: input.id }) : ("模式启动器 " + input.id + " 已注册")));
						modeLaunchers.set(task, entry);
						changed();
						return function () { if (modeLaunchers.get(task) === entry) { modeLaunchers.delete(task); changed(); } };
					}, "tavernUi.registerModeLauncher()");
				},
				registerScriptReaderExtension(input) {
					if (!input || typeof input.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(input.id)) throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.16608d95") ?? "registerScriptReaderExtension 的 id 只能用小写字母、数字、点、下划线和连字符"));
					if (typeof input.render !== "function") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.b80685d8") ?? "registerScriptReaderExtension 需要 render 函数"));
					const owner = ownerOf(this);
					const entry = { key: owner + ":" + input.id, owner: owner, id: input.id, render: input.render };
					return owned(this, function () {
						if (scriptReaderExtensions.some(function (item) { return item.key === entry.key; })) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.a2855858", { p0: input.id }) : ("剧本阅读器扩展 " + input.id + " 已注册")));
						return addTo(scriptReaderExtensions, entry);
					}, "tavernUi.registerScriptReaderExtension()");
				},
				openPanel(panelId, gameId, meta) {
					if (typeof panelId !== "string" || !panelId.trim()) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.67be6b98") ?? "openPanel 需要 panelId")));
					if (meta !== undefined && (meta === null || typeof meta !== "object" || Array.isArray(meta))) return Promise.reject(new TypeError((globalThis.__dshTavernT?.("pluginExtensions.a6b824bd") ?? "openPanel 的 meta 必须是对象")));
					const owner = ownerOf(this);
					const tabId = panelId.indexOf(":") >= 0 ? panelId.trim() : "tavern-plugin:" + owner + ":" + panelId.trim();
					const safeMeta = meta ? Object.assign({}, meta) : undefined;
					if (typeof panelOpener === "function") return Promise.resolve(panelOpener(tabId, String(gameId || ""), safeMeta));
					if (host && host.betterSidebar && typeof host.betterSidebar.openTab === "function") {
						try {
							const seed = safeMeta ? { type: tabId, meta: safeMeta } : { type: tabId };
							host.betterSidebar.openTab(seed, { sessionId: String(gameId || "") });
							return Promise.resolve(true);
						} catch (err) { return Promise.reject(err); }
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
						sessionId: gameId,
						turn: Number(req.turn) || 0,
						...(typeof req.titleSuffix === "string" && req.titleSuffix ? { titleSuffix: req.titleSuffix } : {})
					})).then(function (targetSessionId) {
						return { gameId: String(targetSessionId || "") };
					});
				}
			};
			Object.defineProperty(service, Symbol.for("cordis.tracker"), { value: { associate: "tavernUi", property: "ctx" } });
			return {
				service: service,
				attachHost: function (ctx) { host = ctx; },
				attachPanelOpener: function (fn) { panelOpener = typeof fn === "function" ? fn : null; },
				sidebarPanelAvailable: function (tabId, sessionId) {
					const panel = panels.get(tabId);
					return !!(panel?.sidebar && sessionId && tavernPluginAllowed(panel.owner, sessionId)
						&& (panelOpener || typeof host?.betterSidebar?.openTab === "function"));
				},
				stagePanel: function (sessionId, plugin, id) {
					const panel = panels.get("tavern-plugin:" + plugin + ":" + id);
					const scopes = tavernCardPluginScopes.get();
					return panel?.stage && panel.owner === plugin && scopes && Object.hasOwn(scopes, plugin) &&
						Array.isArray(scopes[plugin]) && tavernPluginAllowed(plugin, sessionId) ? panel : null;
				},
				// The game's card plugins' stage panels with a roundAction, in registration order: [{ owner, id, roundAction }].
				stageRoundActions: function (sessionId) {
					const scopes = tavernCardPluginScopes.get(), rows = [];
					for (const [tabId, panel] of panels) if (panel.stage && panel.roundAction && scopes && Object.hasOwn(scopes, panel.owner) && Array.isArray(scopes[panel.owner]) && tavernPluginAllowed(panel.owner, sessionId))
						rows.push({ owner: panel.owner, id: tabId.slice(tabId.lastIndexOf(":") + 1), roundAction: panel.roundAction });
					return rows;
				},
				variableReceiptSummaries: function (sessionId) {
					const scopes = tavernCardPluginScopes.get();
					return variableReceiptSummaries.filter(({ owner }) => Array.isArray(scopes?.[owner]) && tavernPluginAllowed(owner, sessionId));
				},
				attachCandidateRunner: function (fn) {
					candidateRunner = typeof fn === "function" ? fn : null;
					return function () { if (candidateRunner === fn) candidateRunner = null; };
				},
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
				getSnapshot: function () { return version; },
				mediaRenderer: function (kind) { return mediaRenderers.get(kind); },
				markers: function () { return markers.slice(); },
				messageActions: function () { return messageActions.slice(); },
				composerActions: function () { return composerActions.slice(); },
				cardListViews: function () { return cardListViews.slice(); },
				statusSections: function () { return statusSections.slice(); },
				stageSettings: function () { return stageSettings.slice(); },
				turnViews: function () { return turnViews.slice(); },
				// The latest registered illustrator handling `kind`; without a kind, the latest one that can draw.
				illustrator: function (kind) { for (let index = illustrators.length - 1; index >= 0; index -= 1) if (kind === undefined ? illustrators[index].draw : illustrators[index].kinds.indexOf(kind) >= 0) return illustrators[index]; return null; },
				startGroups: function () { return startGroups.map(function (group) { return { title: group.title, tabs: group.tabs.slice() }; }); },
				// Reply observation (fed by the composer-dock observer) and the two workbench
				// registries. Tavern's renderer uses presentReply/composerSlotFor directly.
				// The last composer leaving a game must not keep its live view and reads alive.
				observeReplies(sessionId) {
					replyObservers.set(sessionId, (replyObservers.get(sessionId) || 0) + 1);
					return () => {
						const remaining = replyObservers.get(sessionId) - 1;
						if (remaining) replyObservers.set(sessionId, remaining);
						else {
							replyObservers.delete(sessionId);
							replyStates.get(sessionId)?.stop();
						}
					};
				},
				publishReply: publishReply,
				// Only subscriptions present before invalidation may catch up. Keep the last
				// event per subscriber, not a queue of intermediate lock holders.
				parkLeases(prove) {
					const waiting = new Map();
					for (const [key, set] of leaseWatchers) for (const entry of set) {
						if (!tavernPluginAllowed(entry.owner, entry.sessionId)) continue;
						const grant = prove(entry.owner, entry.sessionId);
						if (!grant) continue;
						// Reentrant notices take ownership of any delivery still outstanding.
						const previous = entry.waiting;
						const missed = previous?.grant.current() ? previous.missed : null;
						previous?.cancel();
						const item = { key, set, grant, missed, cancel: () => discard(entry, item) };
						entry.waiting = item;
						waiting.set(entry, item);
					}
					function discard(entry, item) {
						item.grant.stop?.();
						waiting.delete(entry);
						if (entry.waiting === item) entry.waiting = null;
					}
					return {
						block(path) {
							for (const [entry, item] of waiting) if (item.grant.path === path) discard(entry, item);
						},
						narrow(revisions, owners, scopes) {
							for (const [entry, item] of waiting) {
								if (!item.grant.valid(revisions, owners, scopes)) discard(entry, item);
							}
						},
						finish(confirmed) {
							for (const [entry, item] of waiting) {
								const { key, set, missed: event } = item;
								// Expiry can itself notify, unsubscribe or start another read.
								if (confirmed && event) purgeLease(key);
								if (entry.waiting !== item) continue;
								const send = confirmed && event && latestLeaseEvent.get(set) === event && set.has(entry)
									&& item.grant.current() && tavernPluginAllowed(entry.owner, entry.sessionId);
								discard(entry, item);
								if (send) deliverLease(entry, event.snapshot, event.cause);
							}
						}
					};
				},
				parkReplies(sessionId, continuous) {
					function capture(entries, read, same) {
						if (!entries?.size) return;
						const before = read(), interrupted = sending.get(before);
						const original = Array.from(entries).filter(entry => tavernPluginAllowed(entry.owner, sessionId));
						return retained => {
							const state = read();
							if (!state || state.streaming) return;
							const pending = new Set();
							for (const entry of original) {
								if (!entries.has(entry) || !retained.has(entry.owner) || same(entry.last, state)) continue;
								if (!same(before, state) || interrupted?.has(entry)) pending.add(entry);
							}
							return { state, pending, deliver() {
								for (const entry of pending) {
									if (!continuous() || !same(read(), state)) break;
									if (entries.has(entry) && tavernPluginAllowed(entry.owner, sessionId)) entry.listener(state);
								}
							} };
						};
					}
					const work = workStatusRecords.get(sessionId);
					const status = capture(work?.listeners, () => work.state, workStatusSame);
					const reply = capture(replySubscribers.get(sessionId), () => currentReply(sessionId), Object.is);
					return (retained, deliverLeases) => {
						// Any callback can interrupt a later batch before its first delivery.
						const workBatch = status?.(retained), replyBatch = reply?.(retained);
						const batches = [workBatch, replyBatch].filter(Boolean);
						for (const batch of batches) sending.set(batch.state, batch.pending);
						try { deliverLeases(); for (const batch of batches) batch.deliver(); }
						finally {
							// Nested reads share these sets. Neither work nor replies can follow a broken card path.
							if (!continuous()) for (const batch of batches) batch.pending.clear();
							for (const batch of batches) sending.delete(batch.state);
						}
					};
				},
				replySnapshot: replySnapshot,
				presentReply: presentReply,
				replyPresenters: function () { return replyPresenters.slice(); },
				composerSlotFor: function (mode) { for (const slot of composerSlots) if (slot.modes.indexOf(mode) >= 0 || (mode === "story" || mode === "script") && slot.modes.indexOf("play") >= 0) return slot; return null; },
				gameModeView: function (key) { return gameModeViews.get(key); },
				composerSlots: function () { return composerSlots.slice(); },
				composerTools: function () { return composerTools.slice(); },
				headerTools: function () { return headerTools.slice(); },
				modeLauncher: function (task) { return modeLaunchers.get(String(task || "")) || null; },
				workbenchTaskRenderer: function () { return workbenchTaskRenderers.find(entry => tavernPluginAllowed(entry.owner, "")) || null; },
				scriptReaderExtensions: function () { return scriptReaderExtensions.slice(); }
			};
		}
		const tavernUiExtensions = createTavernUiExtensions();

		// Stage leases (舞台借用): a gameMode view with presentation 'stage' lends the game a whole,
		// ephemeral stage snapshot per session. Memory only: never Story Timeline, stage state or a save.
		// The stage attaches as consumer; with no consumer the game keeps its page view.
		function createTavernStageLeases() {
			const leases = new Map(), consumers = new Map(), watchers = new Map(), refused = new Set(), off = new Map();
			function notify(sessionId) { for (const fn of Array.from(watchers.get(sessionId) || [])) fn(leases.get(sessionId) || null); }
			function retain(counts, sessionId) {
				counts.set(sessionId, (counts.get(sessionId) || 0) + 1); notify(sessionId);
				let held = true;
				return function () {
					if (!held) return;
					held = false;
					const count = counts.get(sessionId) - 1;
					if (count > 0) counts.set(sessionId, count); else counts.delete(sessionId);
					notify(sessionId);
				};
			}
			return Object.freeze({
				publish(sessionId, lease) { leases.set(sessionId, Object.freeze({ owner: lease.owner, scene: lease.scene, hud: lease.hud || null, props: lease.props, game: lease.game || null })); notify(sessionId); },
				release(sessionId, owner) { const lease = leases.get(sessionId); if (!lease || lease.owner !== owner) return; leases.delete(sessionId); notify(sessionId); },
				get(sessionId) { return leases.get(sessionId) || null; },
				subscribe(sessionId, fn) {
					const set = watchers.get(sessionId) || new Set(); set.add(fn); watchers.set(sessionId, set);
					return function () { set.delete(fn); if (!set.size && watchers.get(sessionId) === set) watchers.delete(sessionId); };
				},
				attach(sessionId) { refused.delete(sessionId); return retain(consumers, sessionId); },
				attached(sessionId) { return consumers.has(sessionId); },
				// Unlike a failure, a confirmed off setting only speaks for this visit.
				stageOff(sessionId) { return retain(off, sessionId); },
				// The stage client is here but cannot take this session (it failed, or its settings cannot be read): until it attaches,
				// the game shows its page view instead of waiting for it.
				refuse(sessionId) { refused.add(sessionId); notify(sessionId); },
				refused(sessionId, { includeOff = false } = {}) { return refused.has(sessionId) || (includeOff && off.has(sessionId)); }
			});
		}
		const tavernStageLeases = createTavernStageLeases();

		// Which of several plugin views (stage, turn text) a game shows: Tavern's own, or a plugin's;
		// remembered per browser. With no choice made a plugin view is used: installing one is asking for it.
		// A card that brings its own view (a DSH card's plugin) opens on it; the choice is then kept per card.
		const TAVERN_VIEW_BUILTIN = "dsh-tavern:builtin";
		function useTavernPluginViewChoice(all, storageBase, sessionId) {
			useTavernUiExtensions();
			const scopes = useTavernCardPluginScopes();
			const [, setVersion] = React.useState(0);
			const views = all.filter(function (entry) { return tavernPluginAllowed(entry.owner, sessionId); });
			const cardView = views.find(function (entry) { return Array.isArray(scopes[entry.owner]) && scopes[entry.owner].length; }) || null;
			// Kept per card: the card this game plays (a plugin may be shared by copies of a card).
			const snapshot = cardView && sessionId ? liveTavernView.getSnapshot(sessionId).view : null;
			const storageKey = cardView && snapshot && snapshot.card ? storageBase + ":" + snapshot.card.path : storageBase;
			let chosen = "";
			try { chosen = window.localStorage.getItem(storageKey) || ""; } catch (_) {}
			const view = chosen === TAVERN_VIEW_BUILTIN ? null : views.find(function (entry) { return entry.key === chosen; }) || cardView || views[0] || null;
			function choose(key) {
				try { window.localStorage.setItem(storageKey, key); } catch (_) {}
				setVersion(function (value) { return value + 1; });
			}
			return { views: views, view: view, card: Boolean(cardView), choose: choose };
		}
		function TavernPluginViewSwitch(props) {
			const h = React.createElement;
			if (!props.choice.views.length) return null;
			const current = props.choice.view ? props.choice.view.key : TAVERN_VIEW_BUILTIN;
			// the shared inline menu, not a native select.
			return h(InlineField, { kind: "menu", label: props.label, className: props.className, value: current, onCommit: props.choice.choose,
				options: [{ key: TAVERN_VIEW_BUILTIN, label: (globalThis.__dshTavernT?.("common.09ceea76") ?? "内置") }].concat(props.choice.views).map(function (entry) { return { value: entry.key, label: entry.label, title: entry.owner || undefined }; }) });
		}

		function useTavernTurnView(sessionId) {
			const views = tavernUiExtensions.turnViews();
			const choice = useTavernPluginViewChoice(views.filter(entry => !entry.after), "dsh-tavern-turn-view", sessionId);
			return {...choice, after: views.filter(entry => entry.after && tavernPluginAllowed(entry.owner, sessionId))};
		}
		function TavernTurnPluginView(props) {
			const {view, input} = props;
			const renderBubbles = (lines, {stageReader} = {}) => {
				const pageId = stageReader?.pageId, panelId = stageReader?.panelId;
				const reader = typeof pageId === 'string' && pageId && typeof panelId === 'string'
					&& tavernUiExtensions.stagePanel(input.gameId, view.owner, panelId)?.stageReader;
				const rows = lines.map(({id, alias, name, mood, text, recording, stageAnchor}) => ({id, alias, name, mood, text,
					recording: recording ? tavernPluginAssetUrl(view.owner, recording) : null,
					stageTarget: reader && typeof stageAnchor === 'string' && stageAnchor.length > 0 && stageAnchor.length <= 128
						? {page:pageId, reader:{plugin:view.owner, id:panelId, anchor:stageAnchor}} : null}));
				return rows.length ? React.createElement(TavernPluginDialogueBubbles, {sessionId:input.gameId,
					owner:JSON.stringify([input.gameId, input.turn, view.key]), lines:rows}) : null;
			};
			const stageEntry = input.greeting === true && input.settled ? React.createElement(tavernStageEntry(input.gameId)) : null;
			const rendered = view.render({...input, renderBubbles, stageEntry});
			return rendered === null || rendered === undefined ? props.fallback : rendered;
		}
		// The stage button a card may place in its opening: one component per game, bound to that game and taking no props, so an
		// element a plugin keeps or copies still means that game only. Kept, so a redraw never remounts the button.
		const tavernStageEntries = new Map();
		function tavernStageEntry(gameId) {
			if (!tavernStageEntries.has(gameId)) tavernStageEntries.set(gameId, () => tavernStageBoundary((globalThis.__dshTavernT?.("common.0725417d") ?? "舞台入口"), React.createElement(GalStageEntryButton, {sessionId: gameId})));
			return tavernStageEntries.get(gameId);
		}
		/** A turn's story in the chosen plugin look; Tavern's own rendering when there is none or it fails. */
		function tavernTurnViewElement(choice, input, body) {
			if (!choice) return body;
			const h = React.createElement;
			const render = (view, fallback) => h(tavernPluginBoundary(), { key: view.key, owner: view.owner, fallback },
				h(TavernTurnPluginView, { view, input: {...input, children: fallback}, fallback }));
			const main = choice.view ? render(choice.view, h(React.Fragment, null, body)) : body;
			return choice.after.length ? h(React.Fragment, null, main, ...choice.after.map(view => render(view, null))) : main;
		}

		function tavernPluginStatusSection(title, body) {
			const h = React.createElement;
			return h("section", { className: "dsh-tavern-status-section dsh-tavern-plugin-status-section" },
				h("div", { className: "dsh-tavern-status-label" }, title), body);
		}
		function TavernPluginStatusSection(props) {
			const body = props.section.render({ gameId: props.sessionId });
			return body ? tavernPluginStatusSection(props.section.title, body) : null;
		}
		function TavernPluginTurnViewSwitch(props) {
			const h = React.createElement;
			const turnView = useTavernTurnView(props.sessionId);
			return turnView.views.length ? h("section", { className: "dsh-tavern-status-section" },
				h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("pluginExtensions.add8a41b") ?? "正文样式")),
				h(TavernPluginViewSwitch, { choice: turnView, label: (globalThis.__dshTavernT?.("pluginExtensions.add8a41b") ?? "正文样式"), className: "dsh-tavern-turn-view-switch" })) : null;
		}
		function TavernPluginStatusSections(props) {
			const h = React.createElement;
			useTavernUiExtensions();
			const sections = tavernUiExtensions.statusSections().filter(function (section) {
				return section.placement === props.placement && tavernPluginAllowed(section.owner, props.sessionId);
			});
			return h(React.Fragment, null, sections.map(function (section) {
				const error = h("div", { className: "dsh-tavern-plugin-error" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.ed57a909", { p0: section.owner }) : ("插件 " + section.owner + " 的内容出错了")));
				return h(tavernPluginBoundary(), { key: section.key + ":" + props.sessionId, owner: section.owner, fallback: tavernPluginStatusSection(section.title, error) },
					h(TavernPluginStatusSection, { section: section, sessionId: props.sessionId }));
			}));
		}
		/** Plugins' header tools of a game (registerHeaderTool): in the header, or as rows of the phone's ⋯ menu (menu). */
		function TavernPluginHeaderTool(props) { return props.tool.render({ gameId: props.sessionId, menu: props.menu === true }) || null; }
		function TavernPluginHeaderTools(props) {
			const h = React.createElement;
			useTavernUiExtensions();
			return h(React.Fragment, null, tavernUiExtensions.headerTools().filter(function (tool) { return tavernPluginAllowed(tool.owner, props.sessionId); }).map(function (tool) {
				return h(tavernPluginBoundary(), { key: tool.key + ":" + props.sessionId, owner: tool.owner, fallback: null }, h(TavernPluginHeaderTool, { tool: tool, sessionId: props.sessionId, menu: props.menu }));
			}));
		}
		function useTavernUiExtensions() {
			// Which plugins a game shows waits on the card plugin scopes (tavernPluginAllowed).
			useTavernCardPluginScopes();
			return React.useSyncExternalStore(tavernUiExtensions.subscribe, tavernUiExtensions.getSnapshot, tavernUiExtensions.getSnapshot);
		}

		// stage: what the stage lends the panel it opened (stage.borrow, the stage's plugin docs); absent in the sidebar.
		function TavernStagePluginPanel({ sessionId, plugin, id, stagePageId, reader, entryAnchor, stage, capabilities, GameSurface }) {
			useTavernUiExtensions();
			const surface = useTavernCardPluginScopes({ sessionId, owner: plugin });
			const panel = tavernUiExtensions.stagePanel(sessionId, plugin, id), h = React.createElement;
			const available = React.useMemo(() => Object.freeze({...panel?.capabilities, ...capabilities}), [panel, capabilities]);
			// Suspense hides its DOM and drops the selection. Reuse only the committed editor,
			// never a new panel or a grant, while this card's permissions are being checked.
			const draft = React.useRef(null), committed = React.useRef(null);
			let content;
			React.useLayoutEffect(() => {
				if (!surface?.Wait) committed.current = content && { content, key: surface?.key, id };
			});
			if (surface?.Wait) {
				const last = committed.current;
				if (surface.focused && surface.focused === draft.current && last?.key === surface.key && last.id === id) return last.content;
				return h(React.Suspense, { fallback: null, key: sessionId }, h(surface.Wait));
			}
			if (!panel) return h("p", { role: "status" }, (globalThis.__dshTavernT?.("pluginExtensions.00a8858e") ?? "这局游戏的插件面板已不可用。"));
			const input = { gameId: sessionId, visible: true, stagePageId, stage, capabilities: available, ...(panel.stageReader && reader ? {reader, entryAnchor} : {}) };
			content = h(React.Suspense, { fallback: null, key: sessionId }, h(tavernPluginBoundary(), {
				key: JSON.stringify([surface?.key, panel.registration]), owner: panel.owner, fallback: h("p", { role: "alert" }, (globalThis.__dshTavernT?.("pluginExtensions.e9f6e3ad") ?? "插件面板加载失败。"))
			}, h("div", { ref: draft, "data-plugin-draft": "", style: { display: "contents" } }, GameSurface ? h(GameSurface, {
				panel, input, admitted: () => tavernUiExtensions.stagePanel(sessionId, plugin, id) === panel && (!surface || surface.current())
			}) : h(panel.render, input))));
			return content;
		}
		// The plugins' pages of the stage's 设置 for this game (registerStageSettings), in registration order: [{ key, title }].
		function useTavernStagePluginSettings(sessionId) {
			useTavernUiExtensions();
			return tavernUiExtensions.stageSettings().filter(function (page) { return tavernPluginAllowed(page.owner, sessionId); }).map(function (page) { return { key: page.key, title: page.title }; });
		}
		// One of them: render({ gameId, compact, Items }) inside the plugin's own boundary; fallback is the stage's error line.
		function TavernStagePluginSettings({ sessionId, pageKey, compact, Items, fallback }) {
			useTavernUiExtensions();
			const page = tavernUiExtensions.stageSettings().find(function (entry) { return entry.key === pageKey && tavernPluginAllowed(entry.owner, sessionId); });
			if (!page) return null;
			return React.createElement(tavernPluginBoundary(), { key: page.key + ":" + sessionId, owner: page.owner, fallback: fallback },
				React.createElement(page.render, { gameId: sessionId, compact: compact, Items: Items }));
		}
		async function findTavernStagePluginPanel(sessionId, plugin, id) {
			// Looking up a panel must not unmount the current game's drafts and reply listeners.
			await tavernCardPluginScopes.load({ keep: true });
			const panel = tavernUiExtensions.stagePanel(sessionId, plugin, id);
			return panel ? {title: panel.title, size: panel.stageSize, ...(panel.stageReader ? {stageReader:true} : {})} : null;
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
		const tavernPluginMediaIndex = (function () {
			const entries = new Map();
			function entryFor(sessionId) {
				let entry = entries.get(sessionId);
				if (entry) return entry;
				entry = { turns: new Set(), version: 0, listeners: new Set(), stop: null, revision: 0 };
				entries.set(sessionId, entry);
				return entry;
			}
			async function refresh(sessionId) {
				const entry = entryFor(sessionId);
				const requested = ++entry.revision;
				try {
					const result = await rpc("pluginMediaTurns", {}, sessionId);
					if (requested !== entry.revision) return;
					entry.turns = new Set((result.turns || []).map(Number));
				} catch (_) { if (requested !== entry.revision) return; }
				entry.version += 1;
				Array.from(entry.listeners).forEach(function (listener) { listener(); });
			}
			function subscribe(sessionId, listener) {
				const entry = entryFor(sessionId);
				entry.listeners.add(listener);
				if (!entry.stop) {
					let stop = function () {};
					try {
						if (tavernSessionSignals && typeof tavernSessionSignals.subscribe === "function") {
							stop = tavernSessionSignals.subscribe(sessionId, "plugin-media", function () { void refresh(sessionId); });
						}
					} catch (_) {}
					entry.stop = stop;
					void refresh(sessionId);
				}
				return function () {
					entry.listeners.delete(listener);
					if (!entry.listeners.size) { entry.stop(); entries.delete(sessionId); }
				};
			}
			return {
				subscribe: subscribe,
				version: function (sessionId) { return entries.get(sessionId) ? entries.get(sessionId).version : 0; },
				has: function (sessionId, turn) { return Boolean(entries.get(sessionId) && entries.get(sessionId).turns.has(Number(turn))); }
			};
		})();

		function useTavernPluginMedia(sessionId, turn, enabled, streaming) {
			const isStreaming = streaming === true;
			const subscribe = React.useCallback(function (listener) { return sessionId ? tavernPluginMediaIndex.subscribe(sessionId, listener) : function () {}; }, [sessionId]);
			const indexVersion = React.useSyncExternalStore(subscribe, function () { return tavernPluginMediaIndex.version(sessionId); });
			const wanted = Boolean(enabled && sessionId && turn > 0 && tavernPluginMediaIndex.has(sessionId, turn));
			const [state, setState] = React.useState({ sessionId: "", turn: 0, key: null, items: [] });
			React.useEffect(function () {
				let active = true;
				if (!wanted) { setState({ sessionId: "", turn: 0, key: null, items: [] }); return; }
				rpc("pluginMediaForTurn", isStreaming ? { turn: turn, streaming: true } : { turn: turn }, sessionId).then(function (result) {
					if (active) setState({ sessionId: sessionId, turn: turn, key: result.key || null, items: Array.isArray(result.items) ? result.items : [] });
				}, function () {});
				return function () { active = false; };
			}, [sessionId, turn, wanted, isStreaming, indexVersion]);
			return state.sessionId === sessionId && state.turn === turn ? { key: state.key, items: state.items } : { key: null, items: [] };
		}

		function tavernPluginMediaUrl(sessionId, item, version) {
			const query = { sessionId: sessionId, id: item.id, v: String(item.updatedAt || "") };
			if (version !== undefined) query.version = String(version);
			return "/api/dsh-tavern/plugin-media?" + new URLSearchParams(query).toString();
		}

		// What the 配图 button is doing for a turn, shown in that turn's text: a placeholder while the
		// illustrator plans the pictures, then a short note when it skipped or failed.
		const tavernIllustrationDrafts = (function () {
			const states = new Map(), listeners = new Set();
			function emit() { Array.from(listeners).forEach(function (listener) { listener(); }); }
			return {
				get: function (sessionId, turn) { return states.get(sessionId + ":" + turn) || null; },
				set: function (sessionId, turn, value) { const key = sessionId + ":" + turn; if (value) states.set(key, value); else states.delete(key); emit(); },
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; }
			};
		})();
		const TAVERN_ILLUSTRATION_NOTICE_MS = 8000;
		// Calls onStart once the turn gains a plugin item it did not have when watching began: the illustrator has accepted
		// the request and its pictures are in progress (生成中… / 「正在生成 CG…」). Resolves to stop(), or null when the turn's
		// items cannot be read (then only draw settling counts).
		async function watchTavernIllustrationStart(sessionId, turn, onStart) {
			const read = function () { return rpc("pluginMediaForTurn", { turn: turn }, sessionId).then(function (result) { return Array.isArray(result && result.items) ? result.items : []; }); };
			let known;
			try { known = new Set((await read()).map(function (item) { return item.id; })); } catch (_) { return null; }
			let stopped = false, unsubscribed = false;
			const stop = tavernPluginMediaIndex.subscribe(sessionId, function () {
				if (stopped || !tavernPluginMediaIndex.has(sessionId, turn)) return;
				read().then(function (items) {
					if (!stopped && items.some(function (item) { return !known.has(item.id); })) { stopped = true; onStart(); }
				}, function () {});
			});
			return function () { stopped = true; if (!unsubscribed) { unsubscribed = true; stop(); } };
		}
		// draw settles only when the pictures are done (or it planned none). onAccepted, given by a request form, is called once
		// the illustrator has taken the request - its first picture for the turn appears, or draw succeeds first - so the form
		// closes then and the progress stays with the turn. A failure before that rejects with the form still open.
		async function runTavernIllustrator(illustrator, sessionId, turn, instruction, onAccepted) {
			let normalizedInstruction;
			if (instruction !== undefined) {
				if (typeof instruction !== "string") throw new TypeError((globalThis.__dshTavernT?.("pluginExtensions.644a8a46") ?? "配图要求必须是文本"));
				normalizedInstruction = instruction.trim();
				if (normalizedInstruction.length > 2000) throw new RangeError((globalThis.__dshTavernT?.("common.591e0d8c") ?? "配图要求不能超过 2000 字"));
			}
			const planning = { planning: true };
			tavernIllustrationDrafts.set(sessionId, turn, planning);
			let draft = null;
			let failure = null;
			let accepted = false, stopWatch = null;
			const accept = function () { if (accepted) return; accepted = true; if (stopWatch) stopWatch(); onAccepted(); };
			try {
				if (onAccepted) stopWatch = await watchTavernIllustrationStart(sessionId, turn, accept);
				const request = { gameId: sessionId, turn: turn };
				if (normalizedInstruction) request.instruction = normalizedInstruction;
				const result = await illustrator.draw(request);
				const notice = result && typeof result.notice === "string" ? result.notice.trim() : "";
				if (notice) draft = { text: notice.slice(0, 200) };
				if (onAccepted) accept();
			} catch (error) { failure = error; draft = { text: String(error && error.message || error).slice(0, 200), failed: true }; }
			finally { if (stopWatch) stopWatch(); }
			if (tavernIllustrationDrafts.get(sessionId, turn) === planning) {
				tavernIllustrationDrafts.set(sessionId, turn, draft);
				if (draft) setTimeout(function () { if (tavernIllustrationDrafts.get(sessionId, turn) === draft) tavernIllustrationDrafts.set(sessionId, turn, null); }, TAVERN_ILLUSTRATION_NOTICE_MS);
			}
			if (failure && instruction !== undefined) throw failure;
		}
		const TAVERN_ILLUSTRATE_TITLE = (globalThis.__dshTavernT?.("pluginExtensions.a7f0bb57") ?? "点击直接配图；长按或右键填写本次画面要求");
		// The 配图 button's gestures, in the chat and on the stage: a click draws at once; a long press (550 ms), a right click
		// or Shift+F10 opens this time's picture request instead (openManual). `release` after that request closes.
		function useTavernIllustratePress(busy, draw, openManual) {
			const pressRef = React.useRef(null), suppressRef = React.useRef(false);
			function clear() {
				if (pressRef.current) clearTimeout(pressRef.current.timer);
				pressRef.current = null;
			}
			function manual() { suppressRef.current = true; clear(); openManual(); }
			React.useEffect(function () { return clear; }, []);
			return {
				release: function () { suppressRef.current = false; },
				handlers: {
					onClick: function (event) {
						if (suppressRef.current) { suppressRef.current = false; event.preventDefault(); return; }
						return draw();
					},
					onPointerDown: function (event) {
						if (busy || event.button !== 0 || event.isPrimary === false) return;
						suppressRef.current = false;
						clear();
						const press = { id: event.pointerId, x: event.clientX, y: event.clientY, timer: null };
						press.timer = setTimeout(function () {
							if (pressRef.current !== press) return;
							pressRef.current = null;
							manual();
						}, 550);
						pressRef.current = press;
					},
					onPointerMove: function (event) {
						const press = pressRef.current;
						if (press && press.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) { clear(); suppressRef.current = true; }
					},
					onPointerUp: function (event) { if (pressRef.current && pressRef.current.id === event.pointerId) clear(); },
					onPointerCancel: function () { if (pressRef.current) suppressRef.current = true; clear(); },
					onPointerLeave: function () { if (pressRef.current) { clear(); suppressRef.current = true; } },
					onContextMenu: function (event) { event.preventDefault(); event.stopPropagation(); manual(); },
					onKeyDown: function (event) { if (event.shiftKey && event.key === "F10") { event.preventDefault(); manual(); } }
				}
			};
		}
		// `items` are the turn's plugin media: once the illustrator attaches a new one, planning is
		// over and that item's own card shows the drawing, so the placeholder goes.
		function TavernIllustrationDraft(props) {
			const subscribe = React.useCallback(function (listener) { return tavernIllustrationDrafts.subscribe(listener); }, []);
			const draft = React.useSyncExternalStore(subscribe, function () { return tavernIllustrationDrafts.get(props.sessionId, props.turn); });
			const known = React.useRef({ draft: null, ids: null });
			const ids = (props.items || []).map(function (item) { return item.id; });
			if (known.current.draft !== draft) known.current = { draft: draft, ids: new Set(ids) };
			if (!draft) return null;
			if (draft.planning && ids.some(function (id) { return !known.current.ids.has(id); })) return null;
			return React.createElement("figure", { className: "dsh-tavern-plugin-media dsh-tavern-illustration" },
				React.createElement("div", { className: draft.failed ? "dsh-tavern-plugin-media-failed" : "dsh-tavern-plugin-media-pending", role: draft.failed ? "alert" : "status" }, draft.planning ? (globalThis.__dshTavernT?.("common.3ba01997") ?? "正在整理画面…") : draft.text));
		}

		// Tavern's illustration card around a picture an illustrator plugin drew: earlier versions,
		// redraw / edit prompt / add, delete, progress and the plugin's own extra buttons.
		function TavernIllustrationCard(props) {
			const h = React.createElement;
			const item = props.item, illustrator = props.illustrator;
			const askConfirm = useTavernConfirm(props.sessionId);
			const history = item.history || [];
			const count = history.length + (item.attachment ? 1 : 0);
			const [selected, setSelected] = React.useState(count - 1);
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState("");
			const [panel, setPanel] = React.useState(null);
			const [draft, setDraft] = React.useState("");
			React.useEffect(function () { setSelected(count - 1); setError(""); }, [item.updatedAt, count]);
			const index = Math.min(Math.max(selected, 0), count - 1);
			const current = index === history.length;
			const url = count ? tavernPluginMediaUrl(props.sessionId, item, current ? undefined : index) : "";
			const working = item.status === "pending" || Boolean(item.activity);
			const context = { gameId: props.sessionId, turn: props.turn, textVersion: item.textVersion, item: item,
				...(current || !count ? {} : { historyIndex: index }) };
			React.useEffect(function () { setPanel(null); setDraft(""); }, [index]);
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
			function open(kind) { setPanel(kind); setDraft(kind === "prompt" ? String((current ? item.prompt : history[index] && history[index].prompt) || item.prompt || "") : ""); }
			const progress = item.activity ? item.activity.progress : item.progress;
			const workingLabel = (item.activity ? item.activity.label : (globalThis.__dshTavernT?.("common.57c08c73") ?? "生成中")) + (typeof progress === "number" && progress > 0 && progress < 1 ? " " + Math.round(progress * 100) + "%" : "…");
			const canCancel = illustrator.cancel && (item.status === "pending" || item.activity && item.activity.cancellable);
			return h("figure", { className: "dsh-tavern-plugin-media dsh-tavern-illustration", "data-kind": item.kind, "data-owner": item.owner,
				"data-dti-plan-align": item.data?.imageLayout?.align, "data-dti-plan-width": item.data?.imageLayout?.width,
				"data-dti-plan-wrap": item.data?.imageLayout?.wrap },
				url ? h("button", { type: "button", className: "dsh-tavern-image-preview", "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.178b8dde") ?? "放大插图"), onClick: function (event) { openSceneImagePreview(url, event.currentTarget, current && illustrator.editPrompt && !busy && !working ? function () { open("prompt"); } : null); } },
					h("img", { src: url, alt: item.caption || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"), loading: "lazy" })) : null,
				item.caption && url ? h("figcaption", null, current ? item.caption : history[index] && history[index].caption || item.caption) : null,
				url ? h("div", { className: "dsh-tavern-image-actions" },
					h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || working, onClick: removeVersion }, (globalThis.__dshTavernT?.("pluginExtensions.0e2f36da") ?? "删除图片")),
					count > 1 ? h(React.Fragment, null,
						h("button", { type: "button", className: "dsh-tavern-btn", "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.b7477332") ?? "上一张插图"), disabled: index <= 0, onClick: function () { setSelected(index - 1); } }, "‹"),
						h("span", null, String(index + 1) + " / " + String(count)),
						h("button", { type: "button", className: "dsh-tavern-btn", "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.2495b930") ?? "下一张插图"), disabled: index >= count - 1, onClick: function () { setSelected(index + 1); } }, "›")) : null,
					// With revise, 重画 opens a panel: the same prompt again, or a prompt rewritten by the wish (or freshly).
					illustrator.revise || illustrator.redraw ? h("button", { type: "button", className: "dsh-tavern-btn", "data-dsh-illustration-action": current ? "redraw" : undefined,
						title: illustrator.revise ? undefined : (globalThis.__dshTavernT?.("pluginExtensions.eb34f851") ?? "按这张图的提示词再画一张，旧图保留为上一个版本"), disabled: busy || working,
						onClick: function () { return illustrator.revise ? open("redraw") : run("redraw"); } }, (globalThis.__dshTavernT?.("common.628ea455") ?? "重画")) : null,
					illustrator.editPrompt ? h("button", { type: "button", className: "dsh-tavern-btn", title: (globalThis.__dshTavernT?.("pluginExtensions.02da670e") ?? "自己改这张图的提示词再画"), disabled: busy || working, onClick: function () { open("prompt"); } }, (globalThis.__dshTavernT?.("pluginExtensions.bec41155") ?? "改提示词")) : null,
					illustrator.add ? h("button", { type: "button", className: "dsh-tavern-btn", title: (globalThis.__dshTavernT?.("pluginExtensions.e2304509") ?? "为这一轮另选一个场景，再加一张插图"), disabled: busy, onClick: function () { open("add"); } }, (globalThis.__dshTavernT?.("pluginExtensions.65bed295") ?? "新增插图")) : null,
					(item.actions || []).length && illustrator.action ? item.actions.map(function (entry) {
						return h("button", { key: entry.id, type: "button", className: "dsh-tavern-btn", "data-dsh-illustration-action": current && entry.id === "image-edit" ? entry.id : undefined, disabled: busy, onClick: async function () {
						if (entry.confirm && !await askConfirm(entry.confirm)) return;
						return run("action", { actionId: entry.id });
					} }, entry.label);
				}) : null) : null,
				panel === "redraw" ? h("div", { className: "dsh-tavern-image-adjust dsh-tavern-image-repaint", role: "region", "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.ce7a7acc") ?? "重画插图") },
					h(TextArea, { value: draft, maxLength: 2000, rows: 2, autoFocus: true, disabled: busy, "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.667db23b") ?? "重画意见（选填）"),
						placeholder: (globalThis.__dshTavernT?.("pluginExtensions.33001638") ?? "想怎么改？例如：改成雨夜，镜头拉近。留空则重新构思画面，或用同一份提示词再画一张"),
						onChange: function (value) { setDraft(value); },
						onKeyDown: function (event) {
							if (event.key === "Escape" && !busy) setPanel(null);
							else if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !busy) { event.preventDefault(); run("revise", { instruction: draft.trim() }); }
						} }),
					h("div", { className: "dsh-tavern-image-repaint-actions" },
						h("button", { type: "button", className: "dsh-tavern-image-repaint-cancel", disabled: busy, onClick: function () { setPanel(null); } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
						illustrator.redraw && !draft.trim() ? h("button", { type: "button", className: "dsh-tavern-btn", title: (globalThis.__dshTavernT?.("pluginExtensions.f578cdc4") ?? "提示词不变，只换随机种子再画一张"), disabled: busy, onClick: function () { return run("redraw"); } }, (globalThis.__dshTavernT?.("pluginExtensions.449ec263") ?? "同提示词重画")) : null,
						h("button", { type: "button", className: "dsh-tavern-btn dsh-tavern-image-repaint-submit", title: draft.trim() ? (globalThis.__dshTavernT?.("pluginExtensions.da20312b") ?? "按意见改写这张图的提示词后重画") : (globalThis.__dshTavernT?.("pluginExtensions.eb34de0f") ?? "重新整理这张图的提示词再画，多跑一次文字模型"), disabled: busy,
							onClick: function () { return run("revise", { instruction: draft.trim() }); } }, draft.trim() ? (globalThis.__dshTavernT?.("pluginExtensions.357d6043") ?? "按意见重画") : (globalThis.__dshTavernT?.("pluginExtensions.70cb5c07") ?? "重新整理提示词")))) : null,
				panel === "prompt" || panel === "add" ? h("div", { className: "dsh-tavern-image-adjust dsh-tavern-image-repaint", role: "region", "aria-label": panel === "prompt" ? (globalThis.__dshTavernT?.("common.db67c7a8") ?? "改提示词重画") : (globalThis.__dshTavernT?.("pluginExtensions.65bed295") ?? "新增插图") },
					h(TextArea, { value: draft, maxLength: 12000, rows: panel === "prompt" ? 6 : 2, autoFocus: true, disabled: busy,
						"aria-label": panel === "prompt" ? (globalThis.__dshTavernT?.("pluginExtensions.dc3e324e") ?? "画面提示词") : (globalThis.__dshTavernT?.("pluginExtensions.01954915") ?? "新插图想画什么（选填）"),
						placeholder: panel === "prompt" ? (globalThis.__dshTavernT?.("pluginExtensions.72a80aee") ?? "直接写画面提示词") : (globalThis.__dshTavernT?.("pluginExtensions.85960f5a") ?? "想画哪个场景？留空由插件另选一个不同的场景"),
						onChange: function (value) { setDraft(value); },
						onKeyDown: function (event) {
							if (event.key === "Escape" && !busy) setPanel(null);
							else if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !busy) { event.preventDefault(); run(panel === "prompt" ? "editPrompt" : "add", panel === "prompt" ? { prompt: draft.trim() } : { instruction: draft.trim() }); }
						} }),
					h("div", { className: "dsh-tavern-image-repaint-actions" },
						h("button", { type: "button", className: "dsh-tavern-image-repaint-cancel", disabled: busy, onClick: function () { setPanel(null); } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
						h("button", { type: "button", className: "dsh-tavern-btn dsh-tavern-image-repaint-submit", disabled: busy || panel === "prompt" && !draft.trim(),
							onClick: function () { return run(panel === "prompt" ? "editPrompt" : "add", panel === "prompt" ? { prompt: draft.trim() } : { instruction: draft.trim() }); } }, panel === "prompt" ? (globalThis.__dshTavernT?.("pluginExtensions.e0424f48") ?? "用这段重画") : (globalThis.__dshTavernT?.("pluginExtensions.65bed295") ?? "新增插图")))) : null,
				working ? h("div", { className: "dsh-tavern-plugin-media-pending", role: "status" }, workingLabel,
					canCancel ? h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { return run("cancel"); } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")) : null) : null,
				!url && item.status === "failed" ? h("div", { className: "dsh-tavern-image-actions" },
					h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: removeVersion }, (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除"))) : null,
				!url && (item.actions || []).length && illustrator.action ? h("div", { className: "dsh-tavern-image-actions" }, item.actions.map(function (entry) {
					return h("button", { key: entry.id, type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: async function () {
						if (entry.confirm && !await askConfirm(entry.confirm)) return;
						return run("action", { actionId: entry.id });
					} }, entry.label);
				})) : null,
				error || item.error ? h("span", { role: "alert", className: "dsh-tavern-settings-error" }, error || (item.status === "failed" ? (globalThis.__dshTavernT?.("pluginExtensions.2fd30ac6") ?? "生成失败：") : "") + item.error) : null);
		}

		function TavernPluginMediaItem(props) {
			useTavernUiExtensions();
			const h = React.createElement;
			const item = props.item;
			// Keep the pending placeholder height until the image loads so tail-following is not clamped back.
			const pendingMode = React.useRef(null);
			const reservePending = React.useCallback(function (figure) {
				pendingMode.current?.();
				pendingMode.current = null;
				if (!figure) return;
				if (item.kind !== "image" || item.status === "failed") {
					figure.style.removeProperty("min-height");
					return;
				}
				if (item.status !== "pending") {
					const image = figure.querySelector("img");
					if (image?.complete) {
						figure.style.removeProperty("min-height");
					} else if (figure.style.minHeight && typeof watchStoryPhoneLayout === "function") {
						pendingMode.current = watchStoryPhoneLayout(figure, function (phone) {
							if (!phone) {
								figure.style.removeProperty("min-height");
								figure.dispatchEvent(new Event("dsh-tavern-media-pending", { bubbles: true }));
							}
						});
					}
					return;
				}
				if (typeof watchStoryPhoneLayout !== "function" || !figure.closest("[data-story-row]")) return;
				pendingMode.current = watchStoryPhoneLayout(figure, function (phone) {
					figure.style.removeProperty("min-height");
					if (!phone) return;
					const height = figure.offsetHeight;
					if (height <= 0) return;
					figure.style.minHeight = height + "px";
					figure.dispatchEvent(new Event("dsh-tavern-media-pending", { bubbles: true }));
				});
			}, [item.kind, item.status]);
			function releasePending(event) {
				pendingMode.current?.();
				pendingMode.current = null;
				const figure = event.currentTarget.closest("figure");
				if (!figure) return;
				figure.style.removeProperty("min-height");
				figure.dispatchEvent(new Event("dsh-tavern-media-pending", { bubbles: true }));
			}
			const caption = item.caption ? h("figcaption", null, item.caption) : null;
			let body;
			const illustrator = item.kind.indexOf("/") > 0 ? tavernUiExtensions.illustrator(item.kind) : null;
			if (illustrator && tavernPluginAllowed(illustrator.owner, props.sessionId)) return h(tavernPluginBoundary(), { owner: illustrator.owner }, h(TavernIllustrationCard, { item: item, illustrator: illustrator, sessionId: props.sessionId, turn: props.turn }));
			if (item.kind.indexOf("/") > 0) {
				const renderer = tavernUiExtensions.mediaRenderer(item.kind);
				if (!renderer) return null;
				body = h(tavernPluginBoundary(), { owner: renderer.owner }, h(renderer.render, { item: Object.assign({}, item, { url: item.attachment ? tavernPluginMediaUrl(props.sessionId, item) : "" }), gameId: props.sessionId, turn: props.turn }));
			} else if (item.status === "pending") {
				body = h("div", { className: "dsh-tavern-plugin-media-pending", role: "status" }, typeof item.progress === "number" ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.8e684e22", { p0: Math.round(item.progress * 100) }) : ("生成中… " + Math.round(item.progress * 100) + "%")) : (globalThis.__dshTavernT?.("common.3a98deb0") ?? "生成中…"));
			} else if (item.status === "failed") {
				body = h("div", { className: "dsh-tavern-plugin-media-failed", role: "status" }, item.error ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.7191485c", { p0: item.error }) : ("生成失败：" + item.error)) : (globalThis.__dshTavernT?.("pluginExtensions.64ba75d9") ?? "生成失败"));
			} else if (item.attachment) {
				const url = tavernPluginMediaUrl(props.sessionId, item);
				if (item.kind === "image") body = h("button", { type: "button", className: "dsh-tavern-image-preview", "aria-label": (globalThis.__dshTavernT?.("pluginExtensions.178b8dde") ?? "放大插图"), onClick: function (event) { openSceneImagePreview(url, event.currentTarget); } }, h("img", { src: url, alt: item.caption || (globalThis.__dshTavernT?.("common.2d814d8f") ?? "插图"), loading: "lazy", onLoad: releasePending, onError: releasePending }));
				else if (item.kind === "video") body = h("video", { src: url, controls: true, preload: "metadata", playsInline: true });
				else body = h("audio", { src: url, controls: true, preload: "metadata" });
			}
			if (!body) return null;
			const isInlineCard = item.kind.indexOf("/") > 0 && !item.attachment;
			return h("figure", { ref: reservePending, className: isInlineCard ? "dsh-tavern-plugin-media dsh-tavern-inline-card" : "dsh-tavern-plugin-media dsh-tavern-illustration", "data-kind": item.kind, "data-owner": item.owner,
				"data-dti-plan-align": item.data?.imageLayout?.align, "data-dti-plan-width": item.data?.imageLayout?.width,
				"data-dti-plan-wrap": item.data?.imageLayout?.wrap }, body, caption);
		}

		function TavernPluginMarker(props) {
			const marker = props.marker;
			const fallback = React.createElement("span", null, props.match[0]);
			let rendered;
			try {
				rendered = marker.render({ match: props.match[0], groups: props.match.slice(1), gameId: props.sessionId, turn: props.turn, streaming: Boolean(props.streaming) });
			} catch (error) {
				try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: marker.owner }) : ("插件 " + marker.owner)), error); } catch (_) {}
				return fallback;
			}
			if (rendered === null || rendered === undefined) return fallback;
			return React.createElement(tavernPluginBoundary(), { owner: marker.owner, fallback: fallback }, rendered);
		}

		/**
		 * Context for renderTavernAssistantBlocks: which markers apply and which
		 * media still needs a place. `placed` collects anchored ids during render.
		 */
		function createTavernPluginTextContext(input) {
			const markers = tavernUiExtensions.markers().filter(function (marker) { return tavernPluginAllowed(marker.owner, input.sessionId); });
			// `extras` are Tavern's own anchored elements (the built-in scene picture).
			const extras = new Map((input.extras || []).filter(function (extra) { return extra.anchor; }).map(function (extra) { return [extra.id, extra]; }));
			const anchored = input.items.filter(function (item) { return Boolean(item.anchor || item.anchorPoint); }).concat(Array.from(extras.values()));
			if (!markers.length && !anchored.length) return null;
			const byId = new Map(input.items.map(function (item) { return [item.id, item]; }));
			const placed = new Set();
			let anchors = anchored
				.filter(function (item) { return !input.streaming || item.streaming === true; })
				.map(function (item) { return { id: item.id, anchor: item.anchor, anchorPoint: item.anchorPoint }; });
			return {
				placed: placed,
				prepare: function (parts) { anchors = resolvePluginTextAnchors(parts, anchors); },
				render: function (text, key, renderText, scripted) {
					const result = segmentPluginText(text, { part: key, markers: markers.map(function (marker) { return marker.pattern; }), anchors: anchors.filter(function (anchor) { return !placed.has(anchor.id); }) });
					result.placed.forEach(function (id) { placed.add(id); });
					if (result.segments.length === 1 && result.segments[0].kind === "text") return renderText(text, key, 0);
					// retain source coordinates; media consumes no source text.
					let sourceOffset = 0;
					return React.createElement(React.Fragment, { key: key }, result.segments.map(function (segment, index) {
						const offset = sourceOffset;
						if (segment.kind === "text") { sourceOffset += segment.text.length; return renderText(segment.text, index, offset); }
						if (segment.kind === "marker") sourceOffset += segment.match[0].length;
						if (segment.kind === "media") {
							if (segment.sourceLength) sourceOffset += segment.sourceLength;
							return React.createElement(React.Fragment, { key: index }, segment.ids.map(function (id) {
								if (extras.has(id)) return React.createElement(React.Fragment, { key: id }, extras.get(id).render());
								const media = React.createElement(TavernPluginMediaItem, { key: id, item: byId.get(id), sessionId: input.sessionId, turn: input.turn });
								return scripted ? React.createElement(TavernScriptLayerMedia, { key: id, id: id }, media) : media;
							}));
						}
						const markerNode = React.createElement(TavernPluginMarker, { key: index, marker: markers[segment.marker], match: segment.match, sessionId: input.sessionId, turn: input.turn, streaming: input.streaming });
						return scripted && typeof TavernScriptLayerMedia === "function"
							? React.createElement(TavernScriptLayerMedia, { key: index, id: "marker:" + key + ":" + index }, markerNode)
							: markerNode;
					}));
				},
				renderHtmlMarkers: function (html) {
					if (!markers.length) return { html: html, after: null };
					const extracted = extractPluginMarkers(html, markers.map(function (marker) { return marker.pattern; }));
					if (!extracted.markers.length) return { html: html, after: null };
					return { html: extracted.html, after: extracted.markers.map(function (segment, index) {
						return React.createElement(TavernPluginMarker, { key: "marker:" + index, marker: markers[segment.marker], match: segment.match, sessionId: input.sessionId, turn: input.turn, streaming: input.streaming });
					}) };
				}
			};
		}

		function TavernPluginActionButtons(props) {
			useTavernUiExtensions();
			const [busy, setBusy] = React.useState("");
			const context = props.context;
			const visible = props.actions.filter(function (entry) {
				if (!entry.when) return true;
				try { return Boolean(entry.when(Object.assign({}, context))); }
				catch (error) { try { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: entry.owner }) : ("插件 " + entry.owner)), error); } catch (_) {} return false; }
			});
			if (!visible.length) return null;
			return React.createElement("div", { className: props.className },
				visible.map(function (entry) {
					const key = entry.owner + ":" + entry.id;
					return React.createElement("button", { key: key, type: "button", className: props.buttonClassName, title: entry.owner, disabled: Boolean(busy) || props.disabled, onClick: async function () {
						setBusy(key);
						try { await entry.run(Object.assign({}, context)); }
						catch (error) { tavernErrorHub.report((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: entry.owner }) : ("插件 " + entry.owner)), error); }
						finally { setBusy(""); }
					} }, busy === key ? entry.label + "…" : entry.label);
				}));
		}

		function TavernPluginMessageActions(props) {
			useTavernUiExtensions();
			const actions = tavernUiExtensions.messageActions().filter(function (entry) { return tavernPluginAllowed(entry.owner, props.sessionId); });
			if (!actions.length) return null;
			return React.createElement(TavernPluginActionButtons, { actions: actions, className: "dsh-tavern-plugin-message-actions", buttonClassName: "dsh-tavern-btn",
				// text: the reply as written, so `when` can show a button only for the replies it fits.
				context: { gameId: props.sessionId, turn: props.turn, settled: props.settled, text: String(props.text || "") } });
		}

		function TavernPluginComposerActions(props) {
			useTavernUiExtensions();
			const actions = tavernUiExtensions.composerActions().filter(function (entry) { return tavernPluginAllowed(entry.owner, props.sessionId); });
			if (!actions.length) return null;
			return React.createElement(TavernPluginActionButtons, { actions: actions, className: "dsh-tavern-plugin-composer-actions", buttonClassName: "dsh-tavern-choice-trigger",
				disabled: props.running, context: { gameId: props.sessionId, turn: props.turn, busy: Boolean(props.running) } });
		}

		function tavernCardListViewCard(card, cardTags) {
			const tags = cardTags ? cardTags(card) : { all: Array.isArray(card.tags) ? card.tags : [], shown: Array.isArray(card.tags) ? card.tags : [] };
			return {
				path: card.path, name: card.displayName || card.name || (globalThis.__dshTavernT?.("common.79091c93") ?? "未命名人物卡"), fileName: String(card.path).replace(/\\/g, "/").split("/").pop(),
				imageUrl: card.hasImage ? tavernCardImageUrl(card.path) : "",
				script: card.script ? { title: card.script.title } : null,
				tags: tags.all, shownTags: tags.shown, starred: Boolean(card.starred), error: card.readError || ""
			};
		}
		// A tile's tags in one line over the cover's top edge: as many as fit, the rest folded into "+N" (the tile's tooltip and
		// its menu's 标签 page list them all). The tags past the fold stay laid out, out of the flow, so each width is read
		// again whenever the line's width changes; scrollWidth is a chip's whole width even while it is cut short.
		function TavernCardGridTags(props) {
			const h = React.createElement, tags = props.tags, line = React.useRef(null);
			const [fit, setFit] = React.useState(tags.length);
			const key = tags.join("\n");
			(React.useLayoutEffect || React.useEffect)(function () {
				const element = line.current;
				if (!element) return undefined;
				function measure() {
					const chips = Array.from(element.children), more = chips.pop(), width = element.clientWidth;
					const gap = parseFloat(getComputedStyle(element).columnGap) || 0;
					let used = 0, count = 0;
					for (; count < chips.length; count++) {
						const next = used + (count ? gap : 0) + chips[count].scrollWidth;
						const rest = count + 1 < chips.length ? gap + more.scrollWidth : 0;
						if (next + rest > width) break;
						used = next;
					}
					// The first tag always shows, cut short if it must.
					setFit(Math.max(1, count));
				}
				measure();
				if (typeof ResizeObserver !== "function") return undefined;
				const observer = new ResizeObserver(measure);
				observer.observe(element);
				return function () { observer.disconnect(); };
			}, [key]);
			if (!tags.length) return null;
			const shown = Math.min(fit, tags.length), folded = tags.length - shown;
			return h("span", { ref: line, className: "dsh-tavern-card-grid-tags", "aria-hidden": "true" },
				tags.map(function (tag, index) {
					return dshCardTag({ key: tag, tone: "quiet", className: "dsh-tavern-card-grid-tag" + (index < shown ? "" : " is-folded") }, tag);
				}),
				dshCardTag({ tone: "quiet", className: "dsh-tavern-card-grid-tag dsh-tavern-card-grid-tag-more" + (folded ? "" : " is-folded") }, "+" + Math.max(1, folded)));
		}

		// Masonry cover gallery (2-6 columns per place, remembered). Natural aspect ratios are
		// cached per cover URL so reopens lay out at true height with minimal shift.
		const TAVERN_CARD_GRID_COLUMNS = [2, 3, 4, 5, 6];
		const TAVERN_CARD_ASPECT_STORAGE = "dsh-tavern-card-aspect-v1";
		const TAVERN_CARD_ASPECT_MIN = 0.52;
		const TAVERN_CARD_ASPECT_MAX = 1.75;
		const TAVERN_CARD_ASPECT_FALLBACK = 0.78;
		const tavernCardAspectCache = (function () {
			const map = new Map();
			try {
				const raw = typeof window !== "undefined" && window.localStorage ? window.localStorage.getItem(TAVERN_CARD_ASPECT_STORAGE) : null;
				if (raw) {
					const parsed = JSON.parse(raw);
					if (parsed && typeof parsed === "object") {
						for (const [k, v] of Object.entries(parsed)) {
							const n = Number(v);
							if (Number.isFinite(n) && n >= TAVERN_CARD_ASPECT_MIN && n <= TAVERN_CARD_ASPECT_MAX) map.set(k, n);
						}
					}
				}
			} catch (_) {}
			let saveTimer = null;
			function persist() {
				saveTimer = null;
				try {
					if (typeof window === "undefined" || !window.localStorage) return;
					const entries = Array.from(map.entries()).slice(-400);
					window.localStorage.setItem(TAVERN_CARD_ASPECT_STORAGE, JSON.stringify(Object.fromEntries(entries)));
				} catch (_) {}
			}
			return {
				get(url) { return url ? (map.get(url) || 0) : 0; },
				set(url, ratio) {
					if (!url || !Number.isFinite(ratio) || ratio <= 0) return false;
					const clamped = Math.round(Math.min(TAVERN_CARD_ASPECT_MAX, Math.max(TAVERN_CARD_ASPECT_MIN, ratio)) * 1000) / 1000;
					const prev = map.get(url);
					if (prev && Math.abs(prev - clamped) < 0.015) return false;
					map.set(url, clamped);
					if (!saveTimer && typeof setTimeout === "function") saveTimer = setTimeout(persist, 400);
					return true;
				}
			};
		})();
		function clampCardAspect(ratio) {
			if (!Number.isFinite(ratio) || ratio <= 0) return TAVERN_CARD_ASPECT_FALLBACK;
			return Math.min(TAVERN_CARD_ASPECT_MAX, Math.max(TAVERN_CARD_ASPECT_MIN, ratio));
		}
		const TAVERN_CARD_MASONRY_EPSILON = 0.08;
		const TAVERN_CARD_MASONRY_GAP_WEIGHT = 0.06;
		function estimateMasonryCardWeight(card, aspect) {
			return (card.imageUrl ? (1 / clampCardAspect(aspect)) : 1.18) + TAVERN_CARD_MASONRY_GAP_WEIGHT;
		}
		function distributeMasonryColumns(cards, colCount) {
			const count = Math.max(1, Math.min(6, Math.round(Number(colCount) || 4)));
			const buckets = Array.from({ length: count }, function () { return []; });
			const heights = new Array(count).fill(0);
			for (let i = 0; i < cards.length; i++) {
				const card = cards[i];
				let minHeight = heights[0];
				for (let c = 1; c < count; c++) {
					if (heights[c] < minHeight) minHeight = heights[c];
				}
				// Pick the leftmost column within visual tolerance of the shortest column so
				// 1-2px rounding differences (e.g. 737x1106 vs 512x768) never leave gaps mid-row.
				let best = 0;
				for (let c = 0; c < count; c++) {
					if (heights[c] <= minHeight + TAVERN_CARD_MASONRY_EPSILON) { best = c; break; }
				}
				buckets[best].push(card);
				heights[best] += estimateMasonryCardWeight(card, tavernCardAspectCache.get(card.imageUrl));
			}
			return buckets;
		}
		// The column count of one place and its setter (remembered); the card list toolbar's − n ＋ drives it.
		function useTavernCardGridColumns(place) {
			const [columns, setColumns] = React.useState(function () { return readTavernCardGridColumns(place); });
			return [columns, function (next) {
				const value = Math.min(TAVERN_CARD_GRID_COLUMNS[TAVERN_CARD_GRID_COLUMNS.length - 1], Math.max(TAVERN_CARD_GRID_COLUMNS[0], next));
				setColumns(value);
				try { window.localStorage.setItem("dsh-tavern-card-grid-cols-" + place, String(value)); } catch (_) {}
			}];
		}
		function readTavernCardGridColumns(place) {
			const fallback = 6;
			try {
				// The plugin's own key, so its users keep their setting.
				const stored = window.localStorage.getItem("dsh-tavern-card-grid-cols-" + place) || window.localStorage.getItem("tavern-card-grid-cols-" + place);
				return Math.min(6, Math.max(2, Math.round(Number(stored) || fallback)));
			} catch (_) { return fallback; }
		}
		function TavernCardGridCover(props) {
			const h = React.createElement;
			const card = props.card;
			const cachedRatio = props.onAspect && tavernCardAspectCache.get(card.imageUrl);
			if (card.imageUrl && !props.failed) {
				return h("span", { className: "dsh-tavern-card-media" + (cachedRatio ? " has-aspect" : ""), style: cachedRatio ? { aspectRatio: String(cachedRatio) } : undefined },
					h("img", {
						className: "dsh-tavern-card-grid-cover", src: card.imageUrl, alt: "", loading: "lazy", decoding: "async",
						onLoad: !props.onAspect ? undefined : function (event) {
							const img = event.currentTarget;
							if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
								if (tavernCardAspectCache.set(card.imageUrl, img.naturalWidth / img.naturalHeight)) {
									props.onAspect();
								}
							}
						},
						onError: function () { if (props.onFailed) props.onFailed(); }
					}));
			}
			const initial = String(card.name || "?").trim().slice(0, 1) || "?";
			return h("span", { className: "dsh-tavern-card-media is-placeholder", "aria-hidden": "true" },
				h("span", { className: "dsh-tavern-card-grid-cover placeholder" },
					h("span", { className: "dsh-tavern-card-placeholder-glyph" }, initial)));
		}
		// Compact views overlay the caption. Desktop keeps the menu next to the
		// title, leaving hover/focus for shortcuts. Right-click still opens the menu.
		function TavernCardGridItem(props) {
			const h = React.createElement, input = props.input, card = props.card;
			const [imageFailed, setImageFailed] = React.useState(false);
			React.useEffect(function () { setImageFailed(false); }, [card.imageUrl]);
			const content = input.menu(card.path);
			const menu = typeof packUi === "object" && packUi && packUi.useContextMenu ? packUi.useContextMenu({ label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: card.name }) : (card.name + " 操作")), content: content }) : null;
			const selected = input.isSelected(card.path);
			const mention = input.mention(card.path);
			const script = card.script && card.script.title ? card.script.title : "";
			const tags = card.shownTags && card.shownTags.length ? card.shownTags : null;
			const star = card.starred && !input.selecting;
			const canStar = typeof input.toggleStar === "function" && !input.selecting;
			const more = menu && content ? dshCardIconButton({
				icon: dshCardIcon("more", 15),
				className: props.uniform ? "dsh-tavern-card-grid-more" : "dsh-tavern-card-grid-more dsh-tavern-card-corner-btn",
				label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: card.name }) : (card.name + " 操作")),
				title: (globalThis.__dshTavernT?.("common.f3ea6d34") ?? "操作"),
				"aria-haspopup": "menu",
				onClick: function (event) { event.stopPropagation(); menu.show(event.currentTarget); }
			}) : null;
			const cornerCount = (canStar ? 1 : 0) + (mention ? 1 : 0) + (!props.uniform && more ? 1 : 0);
			const hasCorner = cornerCount > 0;
			const placeholder = !card.imageUrl || imageFailed;
			const staggerStyle = props.staggerIndex !== undefined && props.staggerIndex !== null
				? { "--dsh-stagger-i": String(props.staggerIndex) }
				: null;
			const itemStyle = hasCorner
				? Object.assign({ "--dsh-tavern-card-corner-n": String(cornerCount) }, staggerStyle || undefined)
				: (staggerStyle || undefined);
			return h("div", Object.assign({ className: "dsh-tavern-card-grid-item" + (hasCorner ? " has-corner" : "") + (input.selecting ? " picking" : "") + (selected ? " selected" : "") + (card.starred ? " starred" : "") + (card.error ? " broken" : ""),
				"data-dsh-stagger": staggerStyle ? "true" : undefined,
				style: itemStyle }, menu && menu.target),
				h("button", Object.assign({
					"data-dsh-list-key": props.uniform && input.place === "library" ? card.path : undefined,
					type: "button", className: "dsh-tavern-card-grid-open" + (placeholder ? " is-placeholder" : ""),
					title: card.error || [card.name, card.fileName ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.fc8d22fd", { p0: card.fileName }) : ("文件：" + card.fileName)) : "", script ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("pluginExtensions.743d310c", { p0: script }) : ("剧本：" + script)) : (globalThis.__dshTavernT?.("pluginExtensions.ba286961") ?? "自由故事"), card.tags.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.93966fd0", { p0: card.tags.join("、") }) : ("标签：" + card.tags.join("、"))) : "", card.starred ? (globalThis.__dshTavernT?.("pluginExtensions.2d2cdabf") ?? "已收藏") : ""].filter(Boolean).join("\n"),
					"aria-label": card.name, "aria-pressed": input.selecting ? selected : undefined,
					disabled: input.busy || (!input.selecting && input.place === "play" && Boolean(card.error)),
					onClick: function (event) { input.open(card.path, event); }
				}, menu && menu.trigger),
					h(TavernCardGridCover, { key: card.imageUrl, card: card, failed: imageFailed, onFailed: function () { setImageFailed(true); }, onAspect: props.onAspect }),
					h("span", { className: props.uniform ? "dsh-ui-card-caption" + (more ? " has-more" : "") : "dsh-tavern-card-overlay" },
						h("span", { className: "dsh-tavern-card-grid-name" }, card.name),
						script ? h("span", { className: "dsh-tavern-card-script-tag" }, dshCardIcon("script", 11), h("span", null, script)) : null)),
				// The band over the cover's top-left edge: the star, then the tags in one line (the rest folded into +N).
				star || tags ? h("div", { className: "dsh-tavern-card-grid-band" },
					star ? h("span", { className: "dsh-tavern-card-star-badge", "aria-hidden": "true" }, dshCardIcon("starFilled", 12)) : null,
					tags ? h(TavernCardGridTags, { tags: tags }) : null) : null,
				input.selecting ? h("span", { className: "dsh-tavern-card-grid-check", "aria-hidden": "true" }, selected ? dshCardIcon("check", 13) : null) : null,
				hasCorner ? h("span", { className: "dsh-tavern-card-grid-corner" },
					canStar ? dshCardIconButton({
						icon: dshCardIcon(card.starred ? "starFilled" : "star", 14),
						className: "dsh-tavern-card-corner-btn" + (card.starred ? " is-starred" : ""),
						disabled: input.busy,
						label: card.starred ? (globalThis.__dshTavernT?.("common.26acae04") ?? "取消收藏") : (globalThis.__dshTavernT?.("common.d07cee78") ?? "收藏"),
						onClick: function (event) { event.stopPropagation(); input.toggleStar(card.path); }
					}) : null,
					mention,
					props.uniform ? null : more) : null,
				menu && menu.layer, props.uniform ? more : null);
		}
		function TavernCardGrid(props) {
			const h = React.createElement;
			const input = props.input, columns = input.columns;
			const [, bumpAspect] = React.useState(0);
			const [staggerActive, setStaggerActive] = React.useState(true);
			const rafRef = React.useRef(null);
			React.useEffect(function () {
				const timer = setTimeout(function () { setStaggerActive(false); }, 420);
				return function () { clearTimeout(timer); };
			}, []);
			const scheduleRelayout = React.useCallback(function () {
				if (rafRef.current) return;
				const schedule = typeof requestAnimationFrame === "function" ? requestAnimationFrame : function (fn) { return setTimeout(fn, 16); };
				rafRef.current = schedule(function () {
					rafRef.current = null;
					bumpAspect(function (n) { return n + 1; });
				});
			}, []);
			React.useEffect(function () {
				return function () {
					if (!rafRef.current) return;
					if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(rafRef.current);
					else clearTimeout(rafRef.current);
					rafRef.current = null;
				};
			}, []);
			const buckets = distributeMasonryColumns(input.cards, columns);
			const staggerIndexByPath = staggerActive ? new Map(input.cards.slice(0, 8).map(function (card, idx) { return [card.path, idx]; })) : null;
			return renderCardGrid(input, "dsh-tavern-card-masonry" + (columns >= 5 ? " dense" : ""),
				buckets.map(function (bucket, colIndex) {
					return h("div", { key: colIndex, className: "dsh-tavern-card-masonry-col" },
						bucket.map(function (card) {
							const staggerIndex = staggerIndexByPath && staggerIndexByPath.get(card.path);
							return h(TavernCardGridItem, { key: card.path, card: card, input: input, staggerIndex: staggerIndex, onAspect: scheduleRelayout });
						}));
				}));
		}
		// Fixed covers keep DOM, keyboard and visual order identical. In particular,
		// decoding a thumbnail cannot move a focused card into another column.
		function TavernDesktopCardGrid({ input }) {
			return renderCardGrid(input, "dsh-ui-card-grid", input.cards.map(function (card) {
				return React.createElement(TavernCardGridItem, { key: card.path, card: card, input: input, uniform: true });
			}));
		}
		function renderCardGrid(input, layout, children) {
			const h = React.createElement;
			if (!input.cards.length) return h(EmptyState, { text: (globalThis.__dshTavernT?.("common.a08eb233") ?? "没有匹配的人物卡"), icon: "search" });
			return h("div", { className: "dsh-tavern-card-grid-container" },
				h("div", { className: "dsh-tavern-card-grid " + layout, style: { "--dsh-tavern-card-grid-cols": String(input.columns) } }, children));
		}
		// One shared gallery for the library and every character picker. Legacy
		// registerCardListView registrations remain accepted, but cannot replace it.
		function TavernCardList(props) {
			const byPath = new Map(props.cards.map(function (card) { return [card.path, card]; }));
			const batch = props.batch || {};
			const input = {
				place: props.place, columns: props.columns,
				cards: props.cards.map(function (card) {
					const view = tavernCardListViewCard(card, props.cardTags);
					if (props.displayName) view.name = props.displayName(card);
					return view;
				}),
				busy: Boolean(props.busy),
				selecting: Boolean(batch.managing),
				isSelected: function (path) { return batch.managing && batch.isSelected(path); },
				toggle: function (path) { if (!props.busy && batch.managing && byPath.has(path)) batch.toggle(path); },
				toggleStar: typeof props.toggleStar === "function" ? function (path) { const card = byPath.get(path); if (card && !props.busy) props.toggleStar(card); } : null,
				// Ctrl / Shift / ⌘ + click starts selecting with that card, as in a file manager.
				open: function (path, event) {
					const card = byPath.get(path);
					if (!card || props.busy) return;
					if (batch.managing) batch.toggle(path);
					else if (event && (event.ctrlKey || event.metaKey || event.shiftKey) && batch.begin) batch.begin([path]);
					else props.open(card);
				},
				menu: function (path) { const card = byPath.get(path); return card && props.menu && !batch.managing ? props.menu(card) : null; },
				mention: function (path) { const card = byPath.get(path); return card && props.mention && !batch.managing ? props.mention(card) : null; }
			};
			const desktop = typeof useTavernDesktopUi === "function" && useTavernDesktopUi();
			return React.createElement(desktop ? TavernDesktopCardGrid : TavernCardGrid, { key: props.place, input: input });
		}
		function tavernPluginTabAllowed(tabId, sessionId) {
			if (typeof tabId !== "string" || !tabId.startsWith("tavern-plugin:")) return true;
			const owner = (typeof tavernUiExtensions !== "undefined" && tavernUiExtensions?.panelOwner?.(tabId)) || tabId.split(":", 2)[1];
			if (!owner) return true;
			const scopes = tavernCardPluginScopes.get(owner);
			// Keep global tabs visible while bindings load; only confirmed card tabs need a game.
			if (!Array.isArray(scopes?.[owner])) return true;
			return Boolean(sessionId && tavernPluginAllowed(owner, sessionId));
		}
		function useTavernSessionCardPath(sessionId) {
			const subscribe = React.useCallback(notify => {
				if (!sessionId || !liveTavernView?.subscribe) return () => {};
				return liveTavernView.subscribe(sessionId, notify, [["card"]], { deferLoad: true });
			}, [sessionId]);
			return React.useSyncExternalStore(subscribe, () => sessionId && liveTavernView?.getSnapshot(sessionId)?.view?.card?.path || "");
		}
