		function createTavernHelperTransport(options) {
			const { parent, token, copy, identity, onContext, onEvent } = options;
			let nextId = 1;
			const pending = Object.create(null);
            let contextReady = null;
			const waitingEvents = new Set();
			function deliverEvent(data) {
				if (!contextReady) { onEvent(data); return; }
				const eventId = String(data.eventId || "");
				if (eventId) waitingEvents.add(eventId);
				contextReady.then(function () { if (eventId) waitingEvents.delete(eventId); onEvent(data); }, function (error) {
					if (eventId) waitingEvents.delete(eventId);
					// Without a usable context the handlers must not run; say so instead of going silent.
					if (eventId) post({ type: "dsh-tavern-helper-event-complete", eventId: eventId, error: (globalThis.__dshTavernT ? globalThis.__dshTavernT("helperFacade.67f05c94", { p0: String(error && error.message || error) }) : ("上下文同步失败：" + String(error && error.message || error))), errorCode: "TAVERN_HELPER_CONTEXT_FAILED", args: copy(data.args || []) });
				});
			}
			function post(message) { parent.postMessage(Object.assign({}, message, { token: token }), "*"); }
			function request(method, args, requestIdentity) {
				// A card may replace its document; DOM listeners must be restored before RPC.
				options.listen(receive);
				return new Promise(function (resolve, reject) {
					const requestId = String(nextId++);
					const owner = { ...(requestIdentity || identity()) };
					// A context refresh can precede the new handler. Its read targets
					// the requested context, even while delayed writes still own the old event.
					if (method === "getTavernHelperContext") owner.eventId = typeof args?.eventId === "string" ? args.eventId : "";
					pending[requestId] = { resolve: resolve, reject: reject, method: method, owner: owner };
					post(Object.assign({ type: "dsh-tavern-helper-call", requestId: requestId, method: method, args: copy(args || {}) }, owner));
				});
			}
			function receive(event) {
				const data = event && event.data;
				if (event.source !== parent || !data || data.token !== token) return;
				if (data.type === "dsh-tavern-helper-context") { const ready = Promise.resolve(onContext(data.contextDelta ? {contextDelta:data.contextDelta} : { context: data.context || {} })); contextReady = ready; ready.then(function () { if (contextReady === ready) contextReady = null; }, function (error) { console.error(error); }); return; }
				// Probes and receipt acks only read event bookkeeping, so a slow context sync must
				// not make a live sandbox look lost; only the event itself waits for its context.
				if (data.type === "dsh-tavern-helper-event-ack") { onEvent(data); return; }
				if (data.type === "dsh-tavern-helper-event-query") {
					if (waitingEvents.has(String(data.eventId || ""))) post({ type: "dsh-tavern-helper-event-state", eventId: String(data.eventId || ""), phase: "queued" });
					else onEvent(data);
					return;
				}
				if (data.type === "dsh-tavern-helper-event") { deliverEvent(data); return; }
				if (data.type !== "dsh-tavern-helper-response") return;
				const task = pending[data.requestId];
				if (!task) return;
				delete pending[data.requestId];
				if (data.ok) {
                    // A variable receipt may need a read-only resync before the
                    // caller can safely read its synchronous compatibility state.
                    try { Promise.resolve(onContext(data.result || {}, task.method)).then(function () { task.resolve(data.result); }, task.reject); }
                    catch (error) { task.reject(error); }
                }
				else {
					const error = new Error(String(data.error || (globalThis.__dshTavernT?.("helperFacade.60d3bf60") ?? "Helper 调用失败")));
					if (typeof data.errorCode === "string" && data.errorCode) error.code = data.errorCode;
					error.dshTavernScriptId = task.owner.scriptId;
					error.dshTavernEventId = task.owner.eventId;
					error.dshTavernMethod = task.method;
					task.reject(error);
				}
			}
			options.listen(receive);
			return Object.freeze({ request: request, post: post });
		}

		function createTavernHelperEventBus(options) {
			const { currentScript, withScript, reportSubscriptions, post } = options;
			const listeners = Object.create(null);
			function eventName(name) {
				const aliases = { message_sent: "MESSAGE_SENT", message_received: "MESSAGE_RECEIVED", message_updated: "MESSAGE_UPDATED", message_swiped: "MESSAGE_SWIPED", message_deleted: "MESSAGE_DELETED", message_edited: "MESSAGE_EDITED", chat_id_changed: "CHAT_CHANGED", chat_created: "CHAT_CREATED", character_page_loaded: "CHARACTER_PAGE_LOADED", generation_started: "GENERATION_STARTED", generation_stopped: "GENERATION_STOPPED", generation_ended: "GENERATION_ENDED", generation_after_commands: "GENERATION_AFTER_COMMANDS", generate_before_combine_prompts: "GENERATE_BEFORE_COMBINE_PROMPTS" };
				return aliases[String(name)] || String(name);
			}
			function removeEventEntry(name, entry) {
				if (listeners[name]) listeners[name].delete(entry);
				reportSubscriptions();
			}
			function listen(name, handler, position, once, officialMvu = false) {
				name = eventName(name);
				if (typeof handler !== "function") throw new TypeError((globalThis.__dshTavernT?.("common.7d23103f") ?? "事件监听器必须是函数"));
				let items = listeners[name] || (listeners[name] = new Set());
				const scriptId = currentScript().id;
				let entry = Array.from(items).find(function (item) { return item.scriptId === scriptId && item.handler === handler; });
				if (!entry) entry = { scriptId: scriptId, handler: handler, once: once === true, officialMvu: officialMvu };
				if (position) items.delete(entry);
				if (position === "first") listeners[name] = new Set([entry].concat(Array.from(items)));
				else items.add(entry);
				reportSubscriptions();
				return { stop: function () { removeEventEntry(name, entry); } };
			}
			async function invokeEventEntry(name, entry, args) {
				if (!listeners[name] || !listeners[name].has(entry)) return;
				// Remove before calling so recursive emits cannot invoke a once-listener twice.
				if (entry.once) removeEventEntry(name, entry);
				const pending = withScript(entry.scriptId, function () { return entry.handler.apply(null, args); });
                return name === "mag_variable_initialized" && options.initializationTiming
                    ? await options.initializationTiming.wait("variable-initialized", pending, entry.scriptId) : await pending;
			}
			async function eventEmit(name) {
				name = eventName(name);
				const args = Array.prototype.slice.call(arguments, 1);
				const items = listeners[name] ? Array.from(listeners[name]) : [];
				// mvu_zod gates validation details on the official panel's checkbox.
				// Our executor has no visible panel: capture those errors for the receipt
				// without changing stored settings, commands, or validation behavior.
				let notification, previous;
				if (name === "mag_command_parsed_for_zod") {
					try {
						notification = options.document && options.document.getElementById("mvu_notification_error");
						if (notification) { previous = notification.checked; notification.checked = true; }
					} catch (_) { notification = null; }
				}
				try { for (const entry of items) await invokeEventEntry(name, entry, args); }
				finally { try { if (notification) notification.checked = previous; } catch (_) {} }
			}
			async function emitHostEvent(eventId, name, args, chatActivation, mvuExecution) {
				name = eventName(name);
				// A synthetic empty CHAT_CHANGED resets Official MVU's last-chat guard while
				// keeping the real chatId; companion UIs must not treat it as leaving the chat.
				const mvuResetOnly = name === "CHAT_CHANGED" && Array.isArray(args) && args[0] === ""
					&& Boolean(options.context && String(options.context()?.chatId || ""));
				const items = (listeners[name] ? Array.from(listeners[name]) : []).filter(function (entry) {
					return !mvuResetOnly || entry.scriptId === "__dsh_official_mvu__";
				});
				for (const entry of items) {
					if (eventId) post({ type: "dsh-tavern-helper-event-progress", eventId: eventId, scriptId: entry.scriptId, phase: "started" });
					let listenerArgs = name === "CHAT_CHANGED" && entry.scriptId === "__lwb_task__" && chatActivation !== undefined
						? args.concat(chatActivation) : args;
					// Companion listeners keep the public MESSAGE_RECEIVED signature.
					if (mvuExecution && entry.officialMvu) listenerArgs = args.concat(mvuExecution);
					try { await invokeEventEntry(name, entry, listenerArgs); }
					catch (error) {
						if (error && typeof error === "object" && !error.dshTavernScriptId) error.dshTavernScriptId = entry.scriptId;
						if (eventId) post({ type: "dsh-tavern-helper-event-progress", eventId: eventId, scriptId: entry.scriptId, phase: "failed" });
						throw error;
					}
					if (eventId) post({ type: "dsh-tavern-helper-event-progress", eventId: eventId, scriptId: entry.scriptId, phase: "completed" });
				}
			}
			function off(name, handler) {
				name = eventName(name);
				if (listeners[name]) for (const entry of Array.from(listeners[name])) if (entry.handler === handler && entry.scriptId === currentScript().id) listeners[name].delete(entry);
				reportSubscriptions();
			}
			function clearMatching(predicate) {
				const scriptId = currentScript().id;
				for (const name of Object.keys(listeners)) for (const entry of Array.from(listeners[name])) {
					if (entry.scriptId === scriptId && predicate(name, entry)) listeners[name].delete(entry);
				}
				reportSubscriptions();
			}
			return Object.freeze({
				clearEvent: function (name) { name = eventName(name); clearMatching(function (key) { return key === name; }); },
				clearListener: function (handler) { clearMatching(function (_name, entry) { return entry.handler === handler; }); },
				clearAll: function () { clearMatching(function () { return true; }); },
				listen: listen, off: off, emit: eventEmit, emitHost: emitHostEvent,
				listenOfficialMvu: (name, handler) => listen(name, handler, null, false, true),
				names: function () { return Object.keys(listeners).filter(function (name) { return listeners[name] && listeners[name].size > 0; }); },
				subscriptionsFor: function (scriptId) { return Object.keys(listeners).filter(function (name) { return listeners[name] && Array.from(listeners[name]).some(function (entry) { return entry.scriptId === scriptId; }); }); }
			});
		}

		function createTavernHelperPopup(options) {
			const { document, parent, token } = options;
			const formattingTags = new Set("b blockquote br code dd div dl dt em h1 h2 h3 h4 h5 h6 hr i li ol p pre small span strong sub sup table tbody td th thead tr u ul".split(" "));
			function popupMarkup(raw) {
				// Parse inertly, then allow only formatting markup and passive attributes.
				const template = document.createElement("template");
				template.innerHTML = raw;
				for (const element of template.content.querySelectorAll("*")) {
					if (element.namespaceURI !== "http://www.w3.org/1999/xhtml" || !formattingTags.has(element.localName)) {
						element.remove();
						continue;
					}
					for (const name of element.getAttributeNames()) {
						if (name !== "class" && name !== "title") element.removeAttribute(name);
					}
				}
				return template.content;
			}
			function HelperPopup(content, type, title, options) {
				const popup = this;
				popup.content = content;
				popup.options = options && typeof options === "object" ? options : {};
				popup.root = null;
				popup.resolve = null;
				let stopWatching = null;
				async function complete(result) {
					const root = popup.root;
					popup.root = null;
					if (root) {
						stopWatching?.();
						stopWatching = null;
						if (root.open) root.close();
						root.remove();
						if (root.ownerDocument === document) parent.postMessage({ type: "dsh-tavern-helper-ui-close", token: token }, "*");
					}
					if (popup.resolve) { const resolve = popup.resolve; popup.resolve = null; resolve(result); }
					return result;
				}
				popup.completeAffirmative = function () { return complete(true); };
				popup.completeNegative = function () { return complete(false); };
				popup.show = function () {
					if (popup.root) return Promise.resolve(false);
					const node = content && content.jquery ? content[0] : content;
					const frameWindow = document.defaultView;
					const artifacts = frameWindow?.frameElement?.__dshTavernHostArtifacts;
					// Trusted card nodes can depend on the parent document's styles and live DOM.
					const hostDocument = artifacts && parent.document;
					const inHost = hostDocument && node?.ownerDocument === hostDocument;
					const targetDocument = inHost ? hostDocument : document;
					const overlay = targetDocument.createElement(inHost ? "dialog" : "div");
					overlay.setAttribute("data-dsh-helper-popup", "");
					if (inHost) {
						overlay.className = "dsh-tavern-prompt";
						overlay.style.cssText = "width:min(920px,calc(100% - 48px));max-width:none;max-height:90vh;padding:0;border:0;background:transparent;overflow:visible";
					} else {
						overlay.style.cssText = "position:fixed;inset:0;z-index:10;display:grid;place-items:center;padding:24px;background:rgba(0,0,0,.64);box-sizing:border-box";
					}
					const panel = targetDocument.createElement("section");
					panel.style.cssText = "width:min(920px,100%);max-height:90vh;overflow:auto;border:1px solid rgba(255,255,255,.2);border-radius:16px;padding:16px;background:#15191f;color:#eef4fb;box-shadow:0 24px 80px rgba(0,0,0,.5);box-sizing:border-box";
					if (title) { const heading = targetDocument.createElement("h2"); heading.textContent = String(title); panel.appendChild(heading); }
					if (node && typeof node.nodeType === "number") panel.appendChild(node);
					else if (node !== undefined && node !== null) {
						const text = document.createElement("div");
						const raw = String(node);
						if (/<[a-z][\s\S]*>/i.test(raw)) text.appendChild(popupMarkup(raw));
						else { text.style.whiteSpace = "pre-wrap"; text.textContent = raw; }
						panel.appendChild(text);
					}
					const actions = targetDocument.createElement("div");
					actions.style.cssText = "display:flex;justify-content:flex-end;gap:10px;margin-top:14px";
					const close = targetDocument.createElement("button");
					close.type = "button"; close.textContent = String(popup.options.okButton || (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭"));
					close.style.cssText = "border:1px solid rgba(255,255,255,.24);border-radius:9px;padding:7px 14px;background:#273241;color:#fff;cursor:pointer";
					close.addEventListener("click", popup.completeAffirmative);
					actions.appendChild(close);
					const cancelButton = popup.options.cancelButton;
					const hasCancel = cancelButton === true || (typeof cancelButton === "string" && cancelButton !== "") || (type === "confirm" && cancelButton !== false);
					if (hasCancel) {
						const cancel = targetDocument.createElement("button");
						cancel.type = "button"; cancel.textContent = typeof cancelButton === "string" && cancelButton ? cancelButton : (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消");
						cancel.style.cssText = "border:1px solid color-mix(in srgb,currentColor 24%,transparent);border-radius:9px;padding:7px 14px;background:none;color:inherit;cursor:pointer";
						cancel.addEventListener("click", popup.completeNegative);
						actions.appendChild(cancel);
					}
					panel.appendChild(actions); overlay.appendChild(panel);
					popup.root = overlay;
					const result = new Promise(function (resolve) { popup.resolve = resolve; });
					try {
						if (inHost) {
							const body = targetDocument.body;
							const abort = function () { if (popup.root === overlay) return popup.completeNegative(); };
							const observer = new frameWindow.MutationObserver(function () {
								if (overlay.parentNode !== body || !overlay.isConnected) abort();
							});
							stopWatching = function () {
								observer.disconnect();
								frameWindow.removeEventListener("pagehide", abort);
							};
							overlay.addEventListener("cancel", function (event) { event.preventDefault(); abort(); });
							overlay.addEventListener("close", abort);
							frameWindow.addEventListener("pagehide", abort, { once: true });
							artifacts.trackNode(overlay);
							body.appendChild(overlay);
							observer.observe(body, { childList: true });
							overlay.showModal();
							if (close.checkVisibility?.({ visibilityProperty: true }) === false) abort();
						} else {
							document.body.appendChild(overlay);
							parent.postMessage({ type: "dsh-tavern-helper-ui-open", token: token }, "*");
						}
					} catch (error) {
						popup.completeNegative();
						return Promise.reject(error);
					}
					return result;
				};
			}
			return HelperPopup;
		}

		function createTavernChatDataFacade(options) {
			const { copy, request } = options;
			const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
			const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
			const reserved = new Set(["message_id", "message", "mes", "role", "is_user", "is_system", "name", "send_date", "swipe_id", "swipes", "swipes_data", "variables", "pluginData", "original_avatar", "force_avatar"]);
			let rows = new Map(), count = 0, metadata = {}, metadataBase = {}, metadataRevision = 0;
            let exposed, descriptors, replacements;
			let binding = "", chatId = "", lifecycleRevision = 0, lastRevision = -1;
			let tail = Promise.resolve(), saving = false, deferred = null;
			function keyOf(value) { return String(value.chatId || "") + ":" + Number(value.lifecycleRevision || 0); }
			function set(target, key, value) {
				Object.defineProperty(target, key, { value: copy(value), writable: true, configurable: true, enumerable: true });
			}
			function reconcile(target, source) {
				for (const key of Object.keys(target)) if (!own(source, key)) delete target[key];
				for (const key of Object.keys(source)) {
					const a = own(target, key) ? target[key] : undefined, b = source[key];
					if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
						reconcile(a, b); if (Array.isArray(a)) a.length = b.length;
					} else set(target, key, b);
				}
			}
			function pluginData(value) {
				const result = {};
				for (const key of Object.keys(value)) if (!reserved.has(key)) set(result, key, value[key]);
				return result;
			}
			function mergeView(target, base, remote, fields) {
				for (const key of new Set(Object.keys(base).concat(Object.keys(remote)))) {
					if (fields && !fields(key)) continue;
					if (own(target, key) !== own(base, key) || !same(target[key], base[key])) continue;
					if (!own(remote, key)) delete target[key];
					else if (target[key] && remote[key] && typeof target[key] === "object" && typeof remote[key] === "object" && Array.isArray(target[key]) === Array.isArray(remote[key])) {
						reconcile(target[key], remote[key]); if (Array.isArray(target[key])) target[key].length = remote[key].length;
					} else set(target, key, remote[key]);
				}
			}
			function coreOf(message) {
				const core = copy(message); delete core.pluginData;
				core.mes = String(message.message || ""); core.is_user = message.role === "user";
				core.variables = copy(message.swipes_data || []);
				return core;
			}
			function identity(core) { return [core.message_id, core.role, core.message, core.swipe_id, core.swipes]; }
            function rowLayoutMatches(id) {
                const actual = Object.getOwnPropertyDescriptor(exposed, String(id));
                const expected = descriptors?.[id];
                return actual && (expected
                    ? actual.get === expected.get && actual.set === expected.set && !replacements.has(id)
                    : actual.value === rows.get(id)?.view);
            }
            function layoutMatches() {
                if (!exposed) return true;
                if (exposed.length !== count) return false;
                for (let id = 0; id < count; id++) if (!rowLayoutMatches(id)) return false;
                return true;
            }
            function rowDirty(row) {
                return !row.core.stub && (!same(pluginData(row.view), row.base) || !same(row.view.variables, row.variablesBase));
            }
            function dirty() {
                return !layoutMatches() || !same(metadata, metadataBase) || [...rows.values()].some(rowDirty);
            }
            function mergeRow(message, revision, acknowledged) {
                const core = coreOf(message), remote = copy(message.pluginData || {});
                const row = rows.get(core.message_id);
                if (!row || !same(identity(row.core), identity(core))) {
                    const view = copy(remote);
                    for (const key of Object.keys(core)) set(view, key, core[key]);
                    return { view, core, base: remote, revision, variablesBase: core.variables,
                        variablesRevision: revision, observedRevision: revision, exposed: row?.exposed };
                }
                const ack = acknowledged?.messages.find(item => item.message_id === core.message_id);
                mergeView(row.view, ack ? ack.data : row.base, remote, key => !reserved.has(key));
                const variableAck = acknowledged?.variableUpdates?.find(item => item.message_id === core.message_id);
                const priorCore = {...row.core, variables: variableAck ? copy(row.variablesBase) : row.variablesBase};
                if (variableAck) priorCore.variables[variableAck.swipe_id] = copy(variableAck.data);
                mergeView(row.view, priorCore, core, key => reserved.has(key));
                if (variableAck || same(row.view.variables, core.variables)) {
                    row.variablesBase = core.variables;
                    row.variablesRevision = revision;
                }
                row.core = core;
                row.observedRevision = revision;
                if (ack || same(pluginData(row.view), remote)) { row.base = remote; row.revision = revision; }
                return row;
            }
			function sync(value, acknowledged, variableDelta) {
                if (!value) return;
                if (saving && !acknowledged) {
                    if (!deferred || keyOf(value) !== keyOf(deferred.value) || Number(value.stateRevision || 0) >= Number(deferred.value.stateRevision || 0)) deferred = {value, variableDelta};
                    return;
                }
                const nextBinding = keyOf(value), revision = Number(value.stateRevision || 0);
                if (binding !== nextBinding) {
                    if (binding && dirty()) console.warn("聊天或历史版本已切换，未保存的插件编辑已隔离，请在当前聊天重新操作");
                    rows = new Map(); count = 0; exposed = descriptors = replacements = undefined;
                    metadata = {}; metadataBase = {}; metadataRevision = revision; lastRevision = -1;
                    binding = nextBinding;
                }
                if (revision < lastRevision && !acknowledged) return;
                chatId = String(value.chatId || ""); lifecycleRevision = Number(value.lifecycleRevision || 0);
                const messages = value.messages || [];
                const variablesOnly = variableDelta && !acknowledged && revision === variableDelta.stateRevision
                    && lastRevision === (variableDelta.kind === 'transaction' ? variableDelta.stateRevision : variableDelta.baseRevision)
                    && count === messages.length;
                if (variablesOnly) {
                    const changed = variableDelta.version === 2 ? (variableDelta.messages || []) : variableDelta.message ? [variableDelta.message] : [];
                    if (exposed && exposed.length !== count) return;
                    for (const row of changed) {
                        const id = row.message_id, source = messages[id];
                        if (exposed && !rowLayoutMatches(id)) continue;
                        if (source) rows.set(id, mergeRow(source, revision));
                        else if (rows.has(id)) {
                            const oldFloor = options.decorateMessage ? options.decorateMessage(copy(row)) : row;
                            rows.set(id, mergeRow(oldFloor, revision));
                        }
                        if (exposed && !descriptors) exposed[id] = rows.get(id)?.view;
                    }
                } else {
                    const validLayout = layoutMatches();
                    if (!validLayout && !acknowledged) return;
                    const present = new Set();
                    const entries = options.messageEntries ? options.messageEntries(messages) : Object.entries(messages);
                    for (const [, message] of entries) {
                        if (!message || (message.stub && value.historyAccess)) continue;
                        present.add(message.message_id);
                        rows.set(message.message_id, mergeRow(message, revision, acknowledged));
                    }
                    for (const [id, row] of rows) {
                        if (id >= messages.length || (!present.has(id) && !row.exposed && !rowDirty(row))) rows.delete(id);
                    }
                    count = messages.length;
                    if (validLayout) refreshExposed();
                }
				const remoteMetadata = copy(value.chatMetadata || {}), ackMetadata = acknowledged && acknowledged.metadata;
				mergeView(metadata, ackMetadata ? ackMetadata.data : metadataBase, remoteMetadata);
				if (ackMetadata || same(metadata, remoteMetadata)) { metadataBase = remoteMetadata; metadataRevision = revision; }
				lastRevision = revision;
			}
			function snapshot() {
				if (!layoutMatches()) throw new Error((globalThis.__dshTavernT?.("helperFacade.952fc140") ?? "saveChat 不支持新增、删除、替换或重排历史消息"));
				const messages = [], variableUpdates = [];
				for (const row of rows.values()) {
                    if (row.core.stub) continue;
					for (const key of reserved) if (key !== "variables" && (own(row.view, key) !== own(row.core, key) || !same(row.view[key], row.core[key]))) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("helperFacade.e0893fc7", { p0: key }) : ("saveChat 不支持修改正文、身份或消息版本: " + key)));
                    if (!same(row.view.variables, row.variablesBase)) {
                        const desired = row.view.variables, base = row.variablesBase, swipe = row.core.swipe_id || 0;
                        if (!Array.isArray(desired) || !Array.isArray(base) || desired.length !== base.length || !base[swipe]
                            || desired.some((value, index) => index !== swipe && !same(value, base[index]))) throw new Error((globalThis.__dshTavernT?.("helperFacade.312e565e") ?? "saveChat 不支持删除变量历史或修改其他消息版本"));
                        variableUpdates.push({message_id:row.core.message_id, swipe_id:swipe, stateRevision:row.variablesRevision, data:copy(desired[swipe])});
                    }
					const data = pluginData(row.view);
					if (!same(data, row.base)) messages.push({ message_id: row.core.message_id, stateRevision: row.revision, data: data });
				}
				const result = { chatId: chatId, lifecycleRevision: lifecycleRevision, messages: messages };
                if (variableUpdates.length) result.variableUpdates = variableUpdates;
				if (!same(metadata, metadataBase)) result.metadata = { stateRevision: metadataRevision, data: copy(metadata) };
				return result;
			}
			function save() {
				const requestedBinding = binding;
				const task = tail.catch(function () {}).then(async function () {
					if (binding !== requestedBinding) throw new Error((globalThis.__dshTavernT?.("helperFacade.1953632c") ?? "聊天已切换，已取消旧聊天的排队保存"));
					const submitted = snapshot();
					if (!submitted.messages.length && !submitted.metadata && !submitted.variableUpdates?.length) return;
					saving = true;
					try {
						const result = await request("saveTavernChatData", { request: submitted });
                        const delta = result?.chatDataDelta || result?.contextDelta;
						if (result?.updated !== true || (!delta && !result.context)) throw new Error((globalThis.__dshTavernT?.("helperFacade.cb13ec9e") ?? "插件聊天数据未保存"));
                        if (delta) {
                            const message = options.decorateMessage(copy(delta.message));
                            const row = rows.get(message.message_id);
                            if (row) rows.set(message.message_id, mergeRow(message, delta.stateRevision, submitted));
                            sync(options.context(), undefined, result.contextDelta);
                        } else sync(result.context, submitted);
					} finally {
						saving = false;
						const pending = deferred; deferred = null; if (pending) sync(pending.value, undefined, pending.variableDelta);
					}
				});
				tail = task;
				task.catch(function (error) { console.error(error); });
				return task;
			}
			function updateMetadata(values, reset) {
				if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error((globalThis.__dshTavernT?.("helperFacade.df0f2745") ?? "聊天元数据必须是对象"));
				if (reset) reconcile(metadata, values);
				else for (const key of Object.keys(values)) set(metadata, key, values[key]);
			}
            function refreshExposed() {
                if (!exposed) return;
                const targetRows = rows, targetReplacements = replacements;
                const previousLength = exposed.length;
                exposed.length = count;
                if (!descriptors) {
                    for (const [id, row] of rows) exposed[id] = row.view;
                    return;
                }
                descriptors.length = count;
                for (let id = previousLength; id < count; id++) {
                    const pair = {
                        get() {
                            if (targetReplacements.has(id)) return targetReplacements.get(id);
                            let row = targetRows.get(id);
                            if (targetRows === rows && (!row || row.core.stub || (!saving && row.observedRevision !== lastRevision))) {
                                const source = options.readMessage(id);
                                if (source) {
                                    row = mergeRow(source, lastRevision);
                                    targetRows.set(id, row);
                                }
                            }
                            if (row) { row.exposed = true; return row.view; }
                            // A retained array from a previous conversation cannot load into the new one.
                            const stub = {message_id:id, stub:true};
                            row = {view: coreOf(stub), core: stub};
                            targetRows.set(id, row);
                            return row.view;
                        },
                        set(value) {
                            const row = targetRows.get(id);
                            if (row && value === row.view) targetReplacements.delete(id);
                            else targetReplacements.set(id, value);
                        }
                    };
                    descriptors[id] = pair;
                    Object.defineProperty(exposed, String(id), {...pair, enumerable:true, configurable:true});
                }
            }
            function exposedChat() {
                if (!exposed) {
                    exposed = [];
                    if (options.readMessage) { descriptors = []; replacements = new Map(); }
                    refreshExposed();
                }
                return exposed;
            }
            sync(options.context());
            return { sync, save, updateMetadata, chat: exposedChat, metadata: () => metadata };
		}

		function installTavernCompatibilityDiagnostics(options) {
			const counts = new Map();
			for (const entry of options.catalog || []) {
				const target = options.surfaces[entry.surface];
				if (!target || !["noop", "reject", "missing"].includes(entry.policy)) continue;
				function record(args) {
					const scriptId = options.currentScript().id;
					const key = scriptId + "\n" + entry.id;
					const count = Math.min(Number.MAX_SAFE_INTEGER, (counts.get(key) || 0) + 1);
					counts.set(key, count);
					// typeof never traverses plugin objects, invokes getters or serializes secrets.
					const argumentTypes = Array.from(args).slice(0, 12).map(value => value === null ? "null" : typeof value);
					options.post({ type: "dsh-tavern-helper-compatibility", scriptId: scriptId, capabilityId: entry.id, count: count, argumentTypes: argumentTypes });
				}
				if (entry.policy === "missing") {
					// Preserve typeof-based fallbacks. This records a lookup, never a successful call.
					Object.defineProperty(target, entry.name, { configurable: true, get: function () { record([]); return undefined; },
						set: function (value) { Object.defineProperty(target, entry.name, { value: value, configurable: true, writable: true }); } });
				} else target[entry.name] = function () {
					record(arguments);
					if (entry.policy === "reject") {
						const error = new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("helperFacade.1f332dfd", { p0: entry.id }) : ("[unsupported] " + entry.id + " 尚未实现，操作未执行")));
						error.code = "TAVERN_CAPABILITY_UNSUPPORTED";
						throw error;
					}
				};
				// Helper scripts also use the same APIs as bare window globals.
				if (entry.surface === "TavernHelper") Object.defineProperty(options.window, entry.name, {
					configurable: true, get: function () { return target[entry.name]; }, set: function (value) { target[entry.name] = value; }
				});
			}
		}

		// @include local-variables.js
        // @include variable-receipts.js
        applyTavernVariableReceipt.indexApi = createIndexedArrayApi({valid: row => Boolean(row && !row.stub), eligible: row => Boolean(row?.variables?.stat_data !== undefined && row?.variables?.schema !== undefined)});
        applyTavernVariableReceipt.turnFields = createTurnFieldIndex();

		function installTavernHelperFacade(options) {
			// @include runtime/character-world-info.js
			// A worldbook document keeps its own read receipt by object identity.
			// A later read (or a deep-copied document) must never lend a baseline
			// to an old object just because it shares a name.
			const worldInfoSnapshots = new WeakMap();
			const functionTools = new Map();
			const { window, copy, context, request: call, Popup: HelperPopup } = options;
			const chatData = options.createChatData({ copy: copy, context: context, request: call, readMessage:options.readMessage, messageEntries:options.messageEntries, decorateMessage:options.decorateMessage });
            const localVariables = options.createLocalVariables({ context, request: call, copy, currentScript: options.currentScript, reportError: error => console.error(error) });
			const worldInfoOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
			const sameWorldInfoValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
			function reconcileWorldInfo(target, submitted, remote) {
				if (!target || !submitted || !remote || typeof target !== "object" || typeof submitted !== "object" || typeof remote !== "object") return;
				for (const key of new Set([...Object.keys(submitted), ...Object.keys(remote)])) {
					const inSubmitted = worldInfoOwn(submitted, key), inRemote = worldInfoOwn(remote, key);
					const currentHas = worldInfoOwn(target, key);
					const locallyUnchanged = inSubmitted ? currentHas && sameWorldInfoValue(target[key], submitted[key]) : !currentHas;
					// Edits made while this save was in flight are newer than the
					// acknowledgement and stay local until the next save.
					if (!locallyUnchanged) continue;
					if (!inRemote) {
						if (currentHas) delete target[key];
						continue;
					}
					if (currentHas && inSubmitted && target[key] && submitted[key] && remote[key]
						&& typeof target[key] === "object" && typeof submitted[key] === "object" && typeof remote[key] === "object"
						&& !Array.isArray(target[key]) && !Array.isArray(submitted[key]) && !Array.isArray(remote[key])) {
						reconcileWorldInfo(target[key], submitted[key], remote[key]);
					} else {
						target[key] = copy(remote[key]);
					}
				}
			}
			function assertWorldInfoRecordCurrent(record) {
				const chatId = String(context().chatId || "");
				if (chatId && record.chatId !== chatId) {
					throw new Error("聊天已切换或世界书绑定已变化，请重新读取世界书后重试");
				}
				if (context().lifecycleRevision !== undefined
					&& Math.max(0, Number(context().lifecycleRevision) || 0) !== record.lifecycleRevision) {
					throw new Error("聊天历史版本已变化，请重新读取世界书后重试");
				}
			}
			async function saveChatData() {
                const chatId = context().chatId, revision = context().lifecycleRevision;
                await localVariables.flush();
                if (context().chatId !== chatId || context().lifecycleRevision !== revision) throw new Error((globalThis.__dshTavernT?.("helperFacade.6cb01efe") ?? "聊天已切换或历史版本已变化，插件数据未保存"));
                return chatData.save();
            }
			const extensionSettings = Object.assign(Object.create(null), copy(context().extensionSettings || {}));
			function projectSetting(object, key, read) {
				const target = object && typeof object === "object" && !Array.isArray(object) ? object : {};
				return new Proxy(target, { get(settings, field) { return field === key ? read(settings[field]) : settings[field]; } });
			}
			function enabledCharacterKeys() {
				const character = options.characterScriptsEnabled ? sillyTavern.characters?.[sillyTavern.characterId] : undefined;
				// The legacy Helper uses the display name. Workshop also checks the ST avatar.
				return [...new Set([character?.avatar, character?.name].filter(Boolean))];
			}
			// Tavern applies enabled card regexes without ST's per-avatar opt-in.
			// Project that host-owned permission without persisting a fabricated setting.
			const settingsView = (official = false) => new Proxy(extensionSettings, {
                set: function (target, key, value) {
                    target[key] = key === "mvu_settings" && options.normalizeMvuSettings ? options.normalizeMvuSettings(value, target[key], official) : value;
                    return true;
                },
				get: function (target, key) {
                    if (key === "mvu_settings" && options.projectMvuSettings) return options.projectMvuSettings(target[key], official);
                    if (key === "regex" && !Array.isArray(target.regex)) return options.readGlobalRegexes ? options.readGlobalRegexes() : [];
					if (key === "tavern_helper") return projectSetting(target[key], "script", script =>
						projectSetting(script, "enabled", enabled => projectSetting(enabled, "characters", enabledCharacterKeys)));
					if (key !== "character_allowed_regex") return target[key];
					const allowed = Array.isArray(target[key]) ? target[key].slice() : [];
					const character = context().character;
					if (character && typeof character === "object") {
						const avatar = character.avatar || String(character.path || "");
						if (!allowed.includes(avatar)) allowed.push(avatar);
					}
					return allowed;
				}
			});
			let savedExtensionSettings = copy(extensionSettings);
			let settingsTail = Promise.resolve();
			// Keep plugin-held object references stable when acknowledging persisted settings.
			function reconcileSettings(target, source) {
				for (const key of Object.keys(target)) if (!Object.prototype.hasOwnProperty.call(source, key)) delete target[key];
				for (const key of Object.keys(source)) {
					const value = source[key], previous = Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined;
					if (value && previous && typeof value === "object" && typeof previous === "object" && Array.isArray(value) === Array.isArray(previous)) {
						reconcileSettings(previous, value);
						if (Array.isArray(previous)) previous.length = value.length;
					} else Object.defineProperty(target, key, { value: copy(value), enumerable: true, configurable: true, writable: true });
				}
			}
			function saveExtensionSettings() {
				// Serialize calls without an unload-sensitive debounce timer. Capture at execution
				// time so a burst of legacy fire-and-forget calls saves the newest edits.
				const task = settingsTail.catch(function () {}).then(async function () {
					const submitted = JSON.parse(JSON.stringify(extensionSettings));
					const result = await call("saveTavernExtensionSettings", { settings: submitted, expectedSettings: savedExtensionSettings });
					if (!result || !result.extensionSettings || result.updated === false) throw new Error((globalThis.__dshTavernT?.("helperFacade.e631644c") ?? "插件设置未保存"));
					const remote = result.extensionSettings;
					for (const key of new Set(Object.keys(submitted).concat(Object.keys(remote)))) {
						// Edits made while the write was in flight stay dirty for the next call.
						if (JSON.stringify(extensionSettings[key]) !== JSON.stringify(submitted[key])) continue;
						if (Object.prototype.hasOwnProperty.call(remote, key)) {
							const patch = Object.create(null); patch[key] = remote[key];
							const current = Object.create(null);
							if (Object.prototype.hasOwnProperty.call(extensionSettings, key)) current[key] = extensionSettings[key];
							reconcileSettings(current, patch);
							Object.defineProperty(extensionSettings, key, { value: current[key], enumerable: true, configurable: true, writable: true });
						} else delete extensionSettings[key];
					}
					savedExtensionSettings = copy(remote);
					return copy(remote);
				});
				settingsTail = task;
				task.catch(function (error) { console.error(error); });
				return task;
			}
			// Both entry points reference the same functions; plugin wrappers stay visible to each other.
			const helper = {};
			const helperNames = ["formatAsTavernRegexedString", "isCharacterTavernRegexesEnabled", "getMessageId", "getIframeName", "errorCatched", "retrieveDisplayedMessage", "initializeGlobal", "waitGlobalInitialized", "triggerSlash", "generateRaw", "injectPrompts", "uninjectPrompts", "getScriptId", "getScriptName", "getScriptInfo", "replaceScriptInfo", "getScriptButtons", "getAllEnabledScriptButtons", "replaceScriptButtons", "updateScriptButtonsWith", "appendInexistentScriptButtons", "getButtonEvent", "getCharData", "getCurrentCharacterName", "getCurrentMessageId", "getLastMessageId", "getChatMessages", "setChatMessages", "createChatMessages", "deleteChatMessages", "getVariables", "getAllVariables", "replaceVariables", "insertOrAssignVariables", "insertVariables", "updateVariablesWith", "deleteVariable", "getTavernRegexes", "replaceTavernRegexes", "updateTavernRegexesWith", "importRawTavernRegex", "replaceWorldbook", "createWorldbookEntries", "deleteWorldbookEntries", "rebindCharWorldbooks", "setLorebookEntries", "createLorebookEntries", "deleteLorebookEntries", "getLorebooks", "getWorldbookNames", "getCharWorldbookNames", "getGlobalWorldbookNames", "getChatWorldbookName", "getWorldbook", "getLorebookEntries", "getCharLorebooks", "getCurrentCharPrimaryLorebook", "getLorebookSettings", "setLorebookSettings", "updateWorldbookWith", "getTavernHelperVersion", "substitudeMacros", "iframe_events", "tavern_events"];
			for (const name of helperNames) Object.defineProperty(helper, name, { enumerable: true, configurable: true, get: function () { return window[name]; }, set: function (value) { window[name] = value; } });
			window.TavernHelper = helper;
			const sessionId = () => String(context().sessionId || context().frameStorageScope?.sessionId || "");
			const worldInfoBridge = createCharacterWorldInfo(window, () => sillyTavern,
				() => JSON.stringify([sessionId(), context().chatId, context().lifecycleRevision, context().character?.path]));
			const sillyTavern = {
                variables: Object.freeze({ local: localVariables.api }),
				Popup: HelperPopup,
				POPUP_TYPE: Object.freeze({ DISPLAY: "display", TEXT: "text", CONFIRM: "confirm", INPUT: "input" }),
				POPUP_RESULT: Object.freeze({ AFFIRMATIVE: 1, NEGATIVE: 0, CANCELLED: null, CUSTOM1: 2 }),
				extensionSettings: settingsView(),
				get characterId() { return context().character && typeof context().character === "object" ? 0 : undefined; },
				ToolManager: Object.freeze({ isToolCallingSupported: function () { return false; } }),
				isToolCallingSupported: function () { return false; },
				canPerformToolCalls: function () { return false; },
				registerFunctionTool: function (tool) {
					if (!tool || typeof tool !== "object" || Array.isArray(tool)) throw new TypeError((globalThis.__dshTavernT?.("helperFacade.2b0dd865") ?? "Function Tool 定义无效"));
					const name = String(tool.name || "").trim();
					if (!name) throw new TypeError((globalThis.__dshTavernT?.("helperFacade.32221432") ?? "Function Tool 名称不能为空"));
					if (typeof tool.action !== "function") throw new TypeError((globalThis.__dshTavernT?.("helperFacade.26b407a6") ?? "Function Tool action 必须是函数"));
					if (!tool.parameters || typeof tool.parameters !== "object" || Array.isArray(tool.parameters)) throw new TypeError((globalThis.__dshTavernT?.("helperFacade.dad802af") ?? "Function Tool parameters 必须是 JSON Schema 对象"));
					functionTools.set(name, tool);
				},
				unregisterFunctionTool: function (name) { functionTools.delete(String(name || "")); },
				// The SillyTavern routes card scripts call are answered in the page (modules/script-card-update.js).
				getRequestHeaders: function () {
					const headers = { "Content-Type": "application/json", "X-CSRF-Token": "dsh-tavern" };
					if (sessionId()) headers["X-DSH-Tavern-Session-Id"] = sessionId();
					if (worldInfoBridge.binding()) headers["X-DSH-Native-WorldInfo"] = "v1";
					return headers;
				},
				getCurrentChatId: function () { return String(context().chatId || ""); },
				getCurrentLocale: function () { return "zh-CN"; },
				getCharacterCardFields: function () { const character = options.readCharacter ? options.readCharacter() : context().character; return options.exposeCharacterScripts(copy(character && (character.data || character) || {}), context().characterScriptAccess); },
				getOneCharacter: async function (avatar) {
					await call("getTavernHelperContext", {});
					const current = sillyTavern.characters[0];
					if (!current) return undefined;
					const requested = avatar === undefined || avatar === null ? "" : String(avatar);
					if (!requested) return current;
					const name = String(current.data?.name || current.name || "");
					const ids = [current.avatar, current.path, name ? name + ".png" : ""].filter(Boolean);
					return ids.includes(requested) ? current : undefined;
				},
				reloadCurrentChat: async function () {
					await call("getTavernHelperContext", {});
				},
				dshWorldInfo: worldInfoBridge,
				updateWorldInfoList: worldInfoBridge.refresh,
				reloadWorldInfoEditor: name => { worldInfoBridge.cache.delete(name); },
				loadWorldInfo: async function (name) {
					let result;
					if (window.__dshTavernHelperCompatibility?.isLocalWorldbook(String(name || "").trim())) {
						const document = window.__dshTavernHelperCompatibility.readLocalWorldInfo(String(name).trim());
						if (!document) throw new Error("找不到本地世界书");
						worldInfoSnapshots.set(document, {
							kind: "local",
							chatId: String(context().chatId || ""),
							lifecycleRevision: Math.max(0, Number(context().lifecycleRevision) || 0),
							expected: copy(document),
							snapshot: null,
							name: String(name || "current"),
						});
						return document;
					}
					result = await call("loadTavernWorldInfo", { name: name });
					const document = copy(result.worldInfo);
					const snapshot = result.snapshot && typeof result.snapshot === "object" ? copy(result.snapshot) : null;
					const contextChatId = String(context().chatId || "");
					if (snapshot && contextChatId && String(snapshot.chatId || "") !== contextChatId) {
						throw new Error("世界书读取回执不属于当前聊天，请重新读取");
					}
					if (snapshot && context().lifecycleRevision !== undefined
						&& Math.max(0, Number(snapshot.lifecycleRevision) || 0) !== Math.max(0, Number(context().lifecycleRevision) || 0)) {
						throw new Error("世界书读取回执已过期，请重新读取");
					}
					worldInfoSnapshots.set(document, {
						kind: "host",
						chatId: snapshot && snapshot.chatId ? String(snapshot.chatId) : contextChatId,
						lifecycleRevision: snapshot && snapshot.lifecycleRevision !== undefined
							? Math.max(0, Number(snapshot.lifecycleRevision) || 0)
							: Math.max(0, Number(context().lifecycleRevision) || 0),
						expected: copy(document),
						snapshot: snapshot,
						name: String(name || "current"),
					});
					return document;
				},
				saveWorldInfo: async function (name, document) {
					const key = String(name || "current");
					const record = worldInfoSnapshots.get(document);
					if (!record) throw new Error((globalThis.__dshTavernT?.("helperFacade.0a1163d1") ?? "保存前请先读取世界书"));
					assertWorldInfoRecordCurrent(record);
					const submitted = copy(document);
					if (record.kind === "host") {
						const request = { name: name, worldInfo: submitted, expectedWorldInfo: copy(record.expected) };
						if (record.snapshot) request.expectedSnapshot = copy(record.snapshot);
						const result = await call("saveTavernWorldInfo", request);
						if (!result || result.updated === false) throw new Error((globalThis.__dshTavernT?.("helperFacade.ac7f3b3c") ?? "世界书未保存"));
						if (!result.worldInfo || typeof result.worldInfo !== "object") throw new Error("世界书保存回执缺少最新文档");
						const remote = copy(result.worldInfo);
						reconcileWorldInfo(document, submitted, remote);
						worldInfoSnapshots.set(document, {
							...record,
							expected: copy(remote),
							snapshot: result.snapshot && typeof result.snapshot === "object" ? copy(result.snapshot) : null,
						});
						if (String(context().chatId || "") === record.chatId && result.worldbook !== undefined) {
							context().worldbook = copy(result.worldbook);
						}
						return;
					}
					if (key !== record.name || !window.__dshTavernHelperCompatibility?.isLocalWorldbook(key)) {
						throw new Error("世界书绑定已变化，请重新读取后重试");
					}
					const remote = window.__dshTavernHelperCompatibility.saveLocalWorldInfo(key, submitted, record.expected);
					reconcileWorldInfo(document, submitted, remote);
					worldInfoSnapshots.set(document, { ...record, expected: copy(remote) });
				},
				callGenericPopup: function (content, type, title, options) {
					// MVU's legacy JSONL compaction is not a DSH history operation. Decline only
					// this maintenance prompt; never delete snapshots or dismiss other confirms.
					const legacyCleanup = typeof content === "string" && (
						content.startsWith("检测到可以清理本聊天文件中的旧变量以减小文件体积，是否清理？") ||
						content.startsWith("Old variables can be removed from this chat to reduce its file size. Clean them now?")
					);
					if (type === "confirm" && legacyCleanup) return Promise.resolve(0);
					return new HelperPopup(content, type, title, options).show().then(function (result) { return result ? 1 : 0; });
				},
				saveChat: saveChatData,
				saveMetadata: saveChatData,
				saveMetadataDebounced: saveChatData,
				deleteMessage: async function (messageId) {
					if (typeof window.deleteChatMessages !== "function") return;
					return await window.deleteChatMessages([messageId]);
				},
				deleteLastMessage: async function () {
					if (typeof window.deleteChatMessages !== "function") return;
					return await window.deleteChatMessages([-1]);
				},
				getChatCompletionModel: function () {
					return String(context().chatCompletionModel || "");
				},
				updateChatMetadata: chatData.updateMetadata,
				saveSettingsDebounced: saveExtensionSettings,
				// ST answers from the device class; scripts use it to pick a layout.
				isMobile: function () {
					try { return /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || window.matchMedia("(pointer: coarse) and (max-width: 1000px)").matches; }
					catch (_) { return false; }
				}
			};
			Object.defineProperty(sillyTavern, "chatMetadata", { enumerable: true, get: chatData.metadata });
			// @include st-compat/context-registry.js
			if (typeof installStVirtualContext === "function") {
				installStVirtualContext({
					window: window,
					facade: sillyTavern,
					context: context,
					copy: copy,
					request: call,
					readCharacter: options.readCharacter,
					exposeCharacterScripts: options.exposeCharacterScripts,
					saveChatData: saveChatData,
					saveExtensionSettings: saveExtensionSettings,
					extensionSettings: extensionSettings,
					HelperPopup: HelperPopup,
					tavernEvents: options.tavernEvents
				});
			}
			options.installContext({ window, facade: sillyTavern, context, readChat: chatData.chat, readExtensionSettings: () => extensionSettings });
			options.installCompatibility({ catalog: context().compatibilityCapabilities, surfaces: { TavernHelper: helper, SillyTavern: sillyTavern }, window: window, currentScript: options.currentScript, post: options.post });
			window.SillyTavern = Object.freeze(sillyTavern);
			const officialMvuContext = Object.freeze(Object.create(sillyTavern, {
				extensionSettings: { value: settingsView(true) },
				getContext: { value: () => officialMvuContext }
			}));
			window.__dshTavernOfficialMvuContext = officialMvuContext;
			window.errorCatched = function (factory) { return function () { try { return factory.apply(this, arguments); } catch (error) { console.error(error); return {}; } }; };
			// Trusted card scripts reach the displayed message like in SillyTavern.
			window.retrieveDisplayedMessage = function (messageId) {
				let found = [];
				try {
					const frame = window.frameElement, host = window.parent;
					// Copy into this realm: jQuery treats another realm's array as one object.
					if (frame && host && host !== window && typeof host.__dshTavernScriptLayers === "function") found = Array.prototype.slice.call(host.__dshTavernScriptLayers(frame.__dshTavernSessionId, Number(messageId)));
				} catch (_) { /* Sandboxed scripts cannot reach the host page. */ }
				return window.jQuery ? window.jQuery(found) : found;
			};
			window.toastr = { success: console.info, info: console.info, warning: console.warn, error: console.error };
			return { sync: function (value, variableDelta) { chatData.sync(value, undefined, variableDelta); localVariables.sync(); }, flushVariables: localVariables.flush };
		}
