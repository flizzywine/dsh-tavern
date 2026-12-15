		function ensureTavernHostJQuery(host) {
			if (host.jQuery && host.jQuery.fn && host.jQuery.fn.jquery) return Promise.resolve();
			const doc = host.document;
			const existing = doc.querySelector('script[data-dsh-tavern-host-jquery]');
			if (existing && existing.tavernReady) return existing.tavernReady;
			const script = doc.createElement('script');
			script.setAttribute('data-dsh-tavern-host-jquery', '');
			script.src = '/api/dsh-tavern/vendor/runtime-assets/jquery/jquery.min.js';
			const previousDollar = host.$;
			script.tavernReady = new Promise(function (resolve, reject) {
				const timer = host.setTimeout(function () { finish(new Error((globalThis.__dshTavernT?.("helperHost.ad61f9f3") ?? "宿主 jQuery 加载超时"))); }, 15000);
				function finish(error) {
					host.clearTimeout(timer);
					script.onload = script.onerror = null;
					script.remove();
					if (error) reject(error); else resolve();
				}
				script.onload = function () {
					if (!host.jQuery || !host.jQuery.fn || !host.jQuery.fn.jquery) return finish(new Error((globalThis.__dshTavernT?.("helperHost.b3ca5c70") ?? "宿主 jQuery 未初始化")));
					if (previousDollar !== undefined && host.$ === host.jQuery) host.jQuery.noConflict();
					finish();
				};
				script.onerror = function () { finish(new Error((globalThis.__dshTavernT?.("helperHost.405502a7") ?? "宿主 jQuery 加载失败"))); };
			});
			doc.head.appendChild(script);
			return script.tavernReady;
		}

		function ensureTavernHostJQueryUi(window) {
			const jQuery = window.jQuery;
			if (typeof jQuery.fn.draggable === "function") return;
			const document = window.document;
			// Run the vendored UMD bundle against the host jQuery on first use.
			const define = undefined;
			__TAVERN_HOST_JQUERY_UI__
		}

        function mountTavernLegacyMessage(options) {
            // Card scripts own this DOM subtree. Keep React's message tree separate
            // so innerHTML replacement cannot detach nodes React still reconciles.
            const node = options.node, native = options.native;
            const text = node.ownerDocument.createElement("div");
            text.className = "mes_text";
            text.textContent = String(options.source || "");
            node.appendChild(text);
            const initial = text.textContent;
            // Source differs from display after macro/regex processing too.
            // Only an actual script DOM edit may replace the native renderer.
            node.hidden = true;
            native.hidden = false;
            text.style.whiteSpace = "pre-wrap";
            const Observer = options.MutationObserver || node.ownerDocument.defaultView.MutationObserver;
            const observer = new Observer(function () {
                const replaced = text.childElementCount > 0 || text.textContent !== initial;
                node.hidden = !replaced;
                native.hidden = replaced;
            });
            observer.observe(text, { childList: true, subtree: true, characterData: true });
            return function () { observer.disconnect(); text.remove(); native.hidden = false; };
        }

        // SillyTavern scripts rewrite the displayed message (phone bubbles, inline
        // widgets) through retrieveDisplayedMessage. React owns the native tree, so
        // scripts get a static copy; once they change it, the copy replaces the
        // native part. A new text rebuilds the copy and announces the render again.
        const tavernRenderedAnnouncements = new Map();
        function announceTavernMessageRendered(view, sessionId, messageId) {
            const key = String(sessionId) + ":" + String(messageId);
            view.clearTimeout(tavernRenderedAnnouncements.get(key));
            tavernRenderedAnnouncements.set(key, view.setTimeout(function () {
                tavernRenderedAnnouncements.delete(key);
                view.dispatchEvent(new view.CustomEvent("dsh-tavern-message-rendered", { detail: { sessionId: String(sessionId), messageId: Number(messageId) } }));
            }, 80));
        }
        function mountTavernScriptLayer(options) {
            const native = options.native, layer = options.layer;
            const view = layer.ownerDocument.defaultView;
            const Observer = options.MutationObserver || view.MutationObserver;
            let takenOver = false, disposed = false;
            layer.hidden = true;
            native.hidden = false;
            const slots = "[data-dsh-script-media]";
            const controls = new Map();
            const controlSelector = "button:is(.fork-voice-button, .fork-bubble-avatar-zoom, .fork-stage-enter-here)";
            const controlAttribute = "data-dsh-script-control";
            const controlCopies = "[" + controlAttribute + "]";
            const voiceStateAttributes = ["aria-label", "aria-busy", "title", "disabled", "data-voice-state"];
            const controlPrefix = view.crypto?.randomUUID?.() || Math.random().toString(36).slice(2);
            let controlNumber = 0;
            function proseText(root, before) {
                const nodes = [], walker = root.ownerDocument.createTreeWalker(root, view.NodeFilter.SHOW_TEXT);
                let text = "", node;
                while ((node = walker.nextNode())) {
                    if (before && (before.compareDocumentPosition(node) & view.Node.DOCUMENT_POSITION_FOLLOWING)) break;
                    if (node.parentElement?.closest(slots + ",button,script,style")) continue;
                    const chunk = node.data.replace(/\s+/g, "");
                    if (!chunk) continue;
                    text += chunk;
                    nodes.push({ node, end: text.length });
                }
                return { text, nodes };
            }
            function newMediaDestination(slot, prose) {
                // The image can arrive after the script already took its copy. Find the
                // last visible prose before the native slot in the script's current DOM.
                const before = proseText(native, slot).text;
                if (!before) return null;
                let end = before.length;
                if (!prose.text.startsWith(before)) {
                    const passage = before.slice(-80);
                    const match = prose.text.indexOf(passage);
                    if (match < 0 || prose.text.indexOf(passage, match + 1) >= 0) return null;
                    end = match + passage.length;
                }
                const edge = prose.nodes.find(item => item.end === end)?.node;
                if (!edge) return null;
                const block = edge.parentElement.closest(".fork-bubble")
                    || edge.parentElement.closest("p,blockquote,li,pre,h1,h2,h3,h4,h5,h6,div");
                if (!block || block === layer || !layer.contains(block)) return null;
                const destination = slot.cloneNode(false);
                let previous = block;
                while (previous.nextElementSibling?.matches(slots)) previous = previous.nextElementSibling;
                previous.after(destination);
                return destination;
            }
            // The copy gives scripts the prose and the media positions. Move each
            // live portal only after takeover, preserving its React state and handlers.
            function placeMedia() {
                const nativeSlots = native.querySelectorAll(slots);
                if (!nativeSlots.length) return;
                const destinations = takenOver ? new Map(Array.from(layer.querySelectorAll(slots), function (slot) {
                    return [slot.getAttribute("data-dsh-script-media"), slot];
                })) : null;
                let prose;
                for (const slot of nativeSlots) {
                    const host = slot.tavernMediaHost;
                    if (!host) continue;
                    const target = destinations ? destinations.get(slot.getAttribute("data-dsh-script-media"))
                        || newMediaDestination(slot, prose ??= proseText(layer)) || layer : slot;
                    if (host.parentNode === target) continue;
                    if (typeof target.moveBefore === "function" && target.isConnected && host.isConnected) target.moveBefore(host, null);
                    else target.append(host);
                }
            }
            const layerObserver = new Observer(function () {
                if (disposed) return;
                if (!takenOver) {
                    takenOver = true;
                    layer.hidden = false;
                    native.hidden = true;
                    syncControls();
                }
                placeMedia();
            });
            function activateControl(event) {
                const copy = event.target.closest?.(controlCopies);
                const source = copy && controls.get(copy.getAttribute(controlAttribute));
                if (!source || !native.contains(source) || source.disabled || event.defaultPrevented) return;
                // Route through the live renderer so React and the stage's delegated
                // Markdown controls both receive the click. Keep the visible anchor for zoom.
                const click = new view.MouseEvent("click", { bubbles: true, cancelable: true });
                click.tavernVisibleControl = copy;
                if (!source.dispatchEvent(click)) event.preventDefault();
                event.stopPropagation();
            }
            function syncControls(changed) {
                for (const copy of layer.querySelectorAll(controlCopies)) {
                    const source = controls.get(copy.getAttribute(controlAttribute));
                    if (!source) continue;
                    if (!native.contains(source)) { copy.remove(); continue; }
                    if (!source.matches(".fork-voice-button") || changed && !changed.has(source)) continue;
                    for (const name of voiceStateAttributes) {
                        const value = source.getAttribute(name);
                        if (value === copy.getAttribute(name)) continue;
                        if (value === null) copy.removeAttribute(name); else copy.setAttribute(name, value);
                    }
                    if (copy.innerHTML !== source.innerHTML) copy.replaceChildren(...Array.from(source.childNodes, node => node.cloneNode(true)));
                }
            }
            function rebuild() {
                if (disposed) return;
                layer.replaceChildren.apply(layer, Array.from(native.childNodes).map(function (node) { return node.cloneNode(true); }));
                for (const slot of layer.querySelectorAll(slots)) slot.replaceChildren();
                controls.clear();
                const copies = layer.querySelectorAll(controlSelector);
                native.querySelectorAll(controlSelector).forEach(function (source, index) {
                    const id = controlPrefix + ":" + ++controlNumber;
                    controls.set(id, source);
                    copies[index].setAttribute(controlAttribute, id);
                });
                // Our own copy is not a script edit.
                layerObserver.takeRecords();
            }
            const nativeObserver = new Observer(function (records) {
                if (!takenOver) {
                    if (records.some(record => record.type !== "attributes")) rebuild();
                    return;
                }
                placeMedia();
                const changed = new Set(records.map(function ({ target }) {
                    return (target.nodeType === 1 ? target : target.parentElement)?.closest(controlSelector);
                }));
                syncControls(changed);
            });
            rebuild();
            layer.addEventListener("click", activateControl);
            layerObserver.observe(layer, { childList: true, subtree: true, characterData: true, attributes: true });
            nativeObserver.observe(native, { childList: true, subtree: true, characterData: true, attributeFilter: voiceStateAttributes });
            announceTavernMessageRendered(view, options.sessionId, options.messageId);
            return function () {
                disposed = true;
                layerObserver.disconnect();
                nativeObserver.disconnect();
                layer.removeEventListener("click", activateControl);
                takenOver = false;
                placeMedia();
                layer.replaceChildren();
                layer.hidden = true;
                native.hidden = false;
            };
        }
        function tavernScriptLayers(document, sessionId, messageId) {
            return Array.from(document.querySelectorAll("[data-dsh-script-layer]")).filter(function (node) {
                return node.getAttribute("data-mesid") === String(messageId)
                    && (!sessionId || node.getAttribute("data-session") === String(sessionId)) && node.isConnected;
            });
        }

		function installTavernTrustedHostFacade(host, frameWindow, priority, names) {
			// A visible mount root supports legacy host detection and panel mounting.
			// Never fake send_textarea: scripts must reach the real composer.
			const virtualDomBridge = (host && host.__dshStVirtualDomBridge && typeof host.__dshStVirtualDomBridge.install === 'function')
				? host.__dshStVirtualDomBridge
				: (typeof installStVirtualDomHost === 'function' ? { install: installStVirtualDomHost } : null);
			const virtualDomHandle = virtualDomBridge && host && host.document && host.document.createElement
				? virtualDomBridge.install({ window: host, document: host.document })
				: null;
			let chatRoot = null, ownsChatRoot = false;
			let sortControl = null, ownsSortControl = false;
			if (!virtualDomHandle) {
				chatRoot = host.document && host.document.getElementById('chat');
				if (!chatRoot && host.document && host.document.createElement) {
					// Prefer the real conversation scroll pane so `#chat .mes[mesid]` and
					// `#chat [data-...]` selectors reach mounted story rows instead of an empty node.
					const scrollPane = typeof host.document.querySelector === 'function'
						? host.document.querySelector('[data-conversation-scroll]') : null;
					if (scrollPane && !scrollPane.id && typeof scrollPane.setAttribute === 'function' && typeof scrollPane.removeAttribute === 'function') {
						chatRoot = scrollPane;
						chatRoot.id = 'chat';
						chatRoot.tavernCompatibilityIdOwner = true;
						chatRoot.tavernCompatibilityOwners = 0;
					} else {
						chatRoot = host.document.createElement('div');
						chatRoot.id = 'chat';
						// This compatibility mount is not another chat viewport. Legacy
						// panel padding must not add a second, page-level scroll range.
						if (chatRoot.style) chatRoot.style.setProperty('display', 'contents', 'important');
						// display:contents has no box, but scripts measure #chat as the reading
						// pane (clip windows, "is my slot visible"). A 0x0 rect hides them.
						chatRoot.getBoundingClientRect = function () {
							const pane = host.document.querySelector('[data-conversation-scroll]');
							return (pane || host.document.documentElement).getBoundingClientRect();
						};
						chatRoot.tavernCompatibilityOwners = 0;
						host.document.body.appendChild(chatRoot);
					}
				}
				ownsChatRoot = chatRoot && typeof chatRoot.tavernCompatibilityOwners === 'number';
				if (ownsChatRoot) chatRoot.tavernCompatibilityOwners++;
				// Legacy sorting scripts address the parent document in trusted mode.
				// This hidden select accepts their UI events only; it has no host listeners.
				sortControl = host.document && host.document.getElementById('world_info_sort_order');
				if (!sortControl && host.document && host.document.createElement) {
					sortControl = host.document.createElement('select');
					sortControl.id = 'world_info_sort_order';
					sortControl.hidden = true;
					const option = host.document.createElement('option');
					option.value = '13';
					option.textContent = (globalThis.__dshTavernT?.("helperHost.eecbb4a2") ?? "自定义排序");
					sortControl.appendChild(option);
					sortControl.tavernCompatibilityOwners = 0;
					host.document.body.appendChild(sortControl);
				}
				ownsSortControl = sortControl && typeof sortControl.tavernCompatibilityOwners === 'number';
				if (ownsSortControl) sortControl.tavernCompatibilityOwners++;
			}
			const frameElement = frameWindow.frameElement, frameDocument = frameWindow.document;
			const bindings = (names || ["SillyTavern", "TavernHelper", "Mvu", "EjsTemplate", "_", "toastr"]).map(function (name) {
				const previous = Object.getOwnPropertyDescriptor(host, name);
				if (previous && !previous.configurable) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("helperHost.22a90a24", { p0: name }) : ("宿主接口不可替换：" + name)));
				const binding = { name: name, previous: previous, active: true, priority: Number(priority) || 0, frameWindow: frameWindow, frameElement: frameElement, frameDocument: frameDocument, toastr: name === "toastr" ? frameWindow.toastr : undefined, get: function () {
                    function rank(owner) {
                        const sessionId = owner.frameWindow.frameElement && owner.frameWindow.frameElement.__dshTavernSessionId;
                        return owner.priority + (host.__dshTavernSelectedSessionId && sessionId ? (sessionId === host.__dshTavernSelectedSessionId ? 1 : -1) : 0);
                    }
                    // document.open() removes the frame's unload listeners. Do
                    // not rely on those listeners to retire its host APIs.
                    let selected = null, newer = null, descriptor = { get: binding.get };
                    while (descriptor && descriptor.get && descriptor.get.tavernHostBinding) {
                        const owner = descriptor.get.tavernHostBinding;
                        let live = owner.active;
                        try {
                            if (owner.frameElement && owner.frameElement.isConnected === false) live = false;
                            if (owner.frameDocument && owner.frameWindow.document !== owner.frameDocument) live = false;
                        } catch (_) { live = false; }
                        if (live) {
                            if (!selected || rank(owner) > rank(selected)) selected = owner;
                            newer = owner;
                        } else {
                            if (owner.release) owner.release();
                            if (newer) newer.previous = owner.previous;
                        }
                        descriptor = owner.previous;
                    }
                    if (!selected) return descriptor && (descriptor.get ? descriptor.get.call(host) : descriptor.value);
                    return name === "toastr" ? selected.toastr : selected.frameWindow[name];
                } };
				binding.get.tavernHostBinding = binding;
				return binding;
			});
			for (const binding of bindings) Object.defineProperty(host, binding.name, { configurable: true, get: binding.get });
			let released = false;
			function release() {
				if (released) return;
				released = true;
				if (virtualDomHandle && typeof virtualDomHandle.uninstall === 'function') virtualDomHandle.uninstall();
				if (ownsSortControl && --sortControl.tavernCompatibilityOwners === 0) sortControl.remove();
				if (ownsChatRoot && --chatRoot.tavernCompatibilityOwners === 0) {
					if (chatRoot.tavernCompatibilityIdOwner) {
						chatRoot.removeAttribute('id');
						delete chatRoot.tavernCompatibilityIdOwner;
						delete chatRoot.tavernCompatibilityOwners;
					} else {
						chatRoot.remove();
					}
				}
				for (const binding of bindings) {
					binding.active = false;
					if (Object.getOwnPropertyDescriptor(host, binding.name)?.get !== binding.get) continue;
					let previous = binding.previous;
					while (previous?.get?.tavernHostBinding && !previous.get.tavernHostBinding.active) previous = previous.get.tavernHostBinding.previous;
					if (previous) Object.defineProperty(host, binding.name, previous);
					else delete host[binding.name];
				}
			}
			for (const binding of bindings) binding.release = release;
			return release;
		}

		function tavernHostJQueryScope(frameWindow) {
            if (!frameWindow?.Function) return null;
            return { document: frameWindow.document, Function: frameWindow.Function, jquery: frameWindow.jQuery,
                sessionId: frameWindow.frameElement?.__dshTavernSessionId };
        }

		function releaseTavernHostJQueryHandlers(host, frameWindow, scope = tavernHostJQueryScope(frameWindow)) {
            if (!host || !scope) return;
            // A trusted script can use either jQuery instance to bind live message
            // nodes. Each instance owns a separate event cache, so inspect both.
            const registries = Array.from(new Set([host.jQuery, scope.jquery])).filter(function (jq) {
                return jq && typeof jq.hasData === "function" && typeof jq._data === "function" && typeof jq.event?.remove === "function";
            });
            if (!registries.length) return;
            const targets = new Set();
            function addDocument(owner, document) {
                if (owner) targets.add(owner);
                if (!document) return;
                targets.add(document);
                for (const node of document.querySelectorAll?.('*') || []) targets.add(node);
            }
            addDocument(host, host.document);
            addDocument(frameWindow, scope.document);
            const sessionId = scope.sessionId;
            if (sessionId) for (const frame of host.document?.querySelectorAll?.('iframe.dsh-tavern-message-frame') || []) {
                if (frame.__dshTavernSessionId !== sessionId) continue;
                try {
                    // Hidden replacement frames may already have handlers too.
                    // Never enter another session or an opaque/cross-origin frame.
                    const document = frame.contentDocument;
                    if (document) addDocument(frame.contentWindow, document);
                } catch (_) { /* Cross-origin documents cannot be inspected. */ }
            }
            // Callback realm identifies the retiring script even on shared DOM.
            // Preserve other scripts' callbacks, including identical namespaces.
            for (const jq of registries) for (const target of targets) {
                if (!jq.hasData(target)) continue;
                const events = jq._data(target, 'events') || {};
                for (const handlers of Object.values(events)) {
                    for (const entry of Array.from(handlers)) {
                        if (entry.handler instanceof scope.Function) {
                            jq.event.remove(target, entry.origType + (entry.namespace ? '.' + entry.namespace : ''), entry.handler, entry.selector);
                        }
                    }
                }
            }
		}

        function createTavernCardFrameResources({ hostWindow, hostDocument, frame, sessionId, trustedCardMode, legacyPhoneScriptIds, storage, visible }) {
            let artifacts, releaseStorage, releaseHostFacade, jqueryScope = null;
            let disposed = false;
            if (trustedCardMode && hostWindow && !hostWindow.__dshStVirtualDomBridge && typeof installStVirtualDomHost === "function") {
                hostWindow.__dshStVirtualDomBridge = Object.freeze({
                    install: installStVirtualDomHost,
                    sync: syncStVirtualDomState,
                    subscribeExtensionsMenuItems: subscribeStExtensionsMenuItems,
                    getExtensionsMenuItems: getStExtensionsMenuItems,
                    uninstall: uninstallStVirtualDomHost
                });
            }
            function openDocument() {
                artifacts = trustedCardMode ? createTavernHostArtifactScope({
                    document: hostDocument, sessionId, legacyPhoneScriptIds, visible
                }) : null;
                frame.__dshTavernHostArtifacts = artifacts;
            }
            function releaseDocument(beforeHostRelease) {
                const scope = jqueryScope;
                const releaseHandlers = scope ? (() => releaseTavernHostJQueryHandlers(hostWindow, frame.contentWindow, scope)) : undefined;
                const hostRelease = releaseHostFacade;
                const releases = [releaseHandlers, artifacts?.dispose, beforeHostRelease, hostRelease, releaseStorage];
                artifacts = releaseHostFacade = releaseStorage = undefined;
                jqueryScope = null;
                for (const release of releases) {
                    try { release?.(); }
                    catch (error) { console.warn("人物卡脚本文档清理失败", error); }
                }
            }
            openDocument();
            frame.__dshTavernRegisterTrustedHost = function (frameWindow, release) {
                releaseHostFacade = release;
                jqueryScope = tavernHostJQueryScope(frameWindow);
            };
            return {
                get disposed() { return disposed; },
                mount(container) {
                    container.appendChild(frame);
                    releaseStorage = forkFrameStorage.register(frame, storage);
                },
                reload() {
                    releaseDocument();
                    openDocument();
                    releaseStorage = forkFrameStorage.register(frame, storage);
                },
                setVisible(next) {
                    visible = next;
                    artifacts?.setVisible(next);
                },
                dispose() {
                    if (disposed) return;
                    disposed = true;
                    releaseDocument(() => frame.remove());
                }
            };
        }

		// @include card-script-patches.js
        // The parent sends the latest complete context after iframe load. Keep
        // archive data out of executable srcdoc and install the facade before
        // companion modules can continue past their existing readiness gate.
        function startTavernHelperFromMessage(metadata, bootstrap) {
            const documentToken = window.crypto?.randomUUID?.() || Date.now() + ":" + Math.random();
            window.__dshTavernHelperReady = new Promise(function (resolve, reject) {
                function receive(event) {
                    const data = event && event.data;
                    if (event.source !== parent || !data || data.token !== documentToken || data.type !== "dsh-tavern-helper-context") return;
                    window.removeEventListener("message", receive);
                    window.__dshTavernHelperDocumentToken = documentToken;
                    window.addEventListener("pagehide", function () { parent.postMessage({ type: "dsh-tavern-helper-reloading", token: documentToken }, "*"); }, { once: true });
                    try { bootstrap(data.context, documentToken); resolve(window.__dshTavernHelperReady); }
                    catch (error) {
                        parent.postMessage({type:"dsh-tavern-helper-bootstrap-failed",token:documentToken,message:String(error && error.message || error)},"*");
                        reject(error);
                    }
                }
                window.addEventListener("message", receive);
                // A real navigation runs this bootstrap again. document.open() can
                // fire another load while keeping the current JavaScript realm.
                window.addEventListener("load", function () {
                    parent.postMessage({ type: "dsh-tavern-helper-document", token: metadata.token, documentToken: documentToken }, "*");
                }, { once: true });
            });
        }

		function buildTavernHelperScriptParts(input) {
			const scripts = Array.isArray(input && input.scripts)
				? input.scripts
				: (input && input.script ? [input.script] : []);
			const metadata = {
				token: String(input && input.token || ""),
				officialMvu: scripts.some(function (script) { return script && script.system === "official-mvu"; }),
				scripts: scripts.map(function (script) {
					return {
						id: String(script && script.id || ""),
						name: String(script && script.name || ""),
						info: String(script && script.info || ""),
						buttons: Array.isArray(script && script.buttons) ? script.buttons : [],
                        buttonsEnabled: !script || script.buttonsEnabled !== false,
						system: String(script && script.system || "")
					};
				})
			};
			const context = input && input.context && typeof input.context === "object" ? input.context : {};
			metadata.frameStorage = input && input.frameStorage || null; // persistent card storage
			const safeMetadata = JSON.stringify(metadata).replace(/</g, "\\u003c");
			const safeContext = input && input.deferContext === true ? "initialContext" : JSON.stringify(context).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
            const deferred = input && input.deferContext === true;
            const bootstrapMetadata = deferred ? 'Object.assign(' + safeMetadata + ',{token:documentToken})' : safeMetadata;
			let bootstrap = '(' + tavernHelperScriptBootstrap.toString() + ')(' + bootstrapMetadata + ',' + safeContext + ',{'
				+ 'installFrameStorage:' + installFrameStorage.toString() + ','
				+ 'createInitializationTiming:' + createTavernInitializationTiming.toString() + ','
				+ 'createTransport:' + createTavernHelperTransport.toString() + ','
                + 'createIndexedArrayApi:' + createIndexedArrayApi.toString() + ','
                + 'createOrderedNumericIndex:' + createOrderedNumericIndex.toString() + ','
                + 'createTurnFieldIndex:' + createTurnFieldIndex.toString() + ','
                + 'applyVariableReceipt:' + applyTavernVariableReceipt.toString() + ','
				+ 'createMessageReader:' + createTavernHelperMessageReader.toString() + ','
                + 'createMessageWriter:' + createTavernHelperMessageWriter.toString() + ','
                + 'createMessageCreator:' + createTavernHelperMessageCreator.toString() + ','
                + 'installContext:' + installTavernHelperContext.toString() + ','
                + 'isCurrentContext:' + isCurrentTavernHelperContext.toString() + ','
                + 'installUtilities:' + installTavernHelperUtilities.toString() + ','
                + 'installCompatibilityApi:' + installTavernHelperCompatibilityApi.toString() + ','
                + 'installPromptApi:' + installTavernHelperPromptApi.toString() + ','
                + 'installMacros:' + installTavernHelperMacroApi.toString() + ','
                + 'installDisplay:' + installTavernHelperDisplayApi.toString() + ','
                + 'installGeneration:' + installTavernHelperGenerationApi.toString() + ','
                + 'installEventApi:' + installTavernHelperEventApi.toString() + ','
                + 'createRegexEngine:' + createTavernRegexEngine.toString() + ','
                + 'installRegexApi:' + installTavernHelperRegexApi.toString() + ','
				+ 'createEvents:' + createTavernHelperEventBus.toString() + ','
				+ 'createPopup:' + createTavernHelperPopup.toString() + ','
				+ 'installCompatibility:' + installTavernCompatibilityDiagnostics.toString() + ','
				+ 'createHistoryReader:' + createTavernHistoryReader.toString() + ','
                + 'createResourceReader:' + createTavernResourceReader.toString() + ','
                + 'createChatData:' + createTavernChatDataFacade.toString() + ','
                + 'createLocalVariables:' + createTavernLocalVariables.toString() + ','
				+ 'installBackgroundModel:' + installTavernBackgroundModel.toString() + ','
				+ 'installFacade:' + installTavernHelperFacade.toString() + '});';
            if (deferred) bootstrap = '(' + startTavernHelperFromMessage.toString() + ')(' + safeMetadata + ',function(initialContext,documentToken){' + bootstrap + '});';
			const modules = scripts.map(function (script) {
				return { id: String(script && script.id || ""), system: String(script && script.system || ""), assetUrl: String(script && script.assetUrl || ""), content: patchCardScript(script) };
			});
			const loaderSource = 'await window.__dshTavernHelperReady;\n'
                + 'const createTavernFrameLifecycle=' + createTavernFrameLifecycle.toString() + ';\n'
				+ 'const createTavernPreviewWindow=' + createTavernPreviewWindow.toString() + ';\n'
				+ 'const loadModule=' + loadTavernHelperModule.toString() + ';\n'
				+ 'const createMvuLoader=' + createMvuBundleLoader.toString() + ';\n'
				+ 'const scripts=' + JSON.stringify(modules).replace(/</g, "\\u003c") + ';\n'
				+ 'const token=' + (deferred ? 'window.__dshTavernHelperDocumentToken' : JSON.stringify(metadata.token)) + ';\n'
                + (input?.trustedCardMode === true || input?.previewScope === true ? '' : '(' + installTavernEmbeddedImages.toString() + ')(token,' + JSON.stringify(TAVERN_EMBEDDED_IMAGE_PATH.source) + ');\n')
				+ 'try{'
				+ (input && input.trustedCardMode ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("helperHost.4c1e0a74", { p0: installTavernTrustedHostFacade.toString() }) : ('const frame=window.frameElement,artifacts=frame.__dshTavernHostArtifacts;await frame.__dshTavernPrepareTrustedHost();if(window.frameElement!==frame||frame.__dshTavernHostArtifacts!==artifacts)throw new Error("人物卡脚本已关闭");window.$=window.jQuery=artifacts?artifacts.bindJQuery(window.parent.jQuery):window.parent.jQuery;const installHostFacade=' + installTavernTrustedHostFacade.toString() + ';const releaseHostFacade=installHostFacade(window.parent,window);frame.__dshTavernRegisterTrustedHost?.(window,releaseHostFacade);const deferReleaseHostFacade=()=>{Promise.resolve().then(releaseHostFacade);};window.addEventListener("pagehide",deferReleaseHostFacade,{once:true});window.addEventListener("unload",deferReleaseHostFacade,{once:true});\n')) : '')
				+ 'const installComposer=' + installLegacyTavernComposer.toString() + ';await installComposer();\n'
                + (input && input.trustedCardMode ? 'window.__dshTavernComposerWindow=(' + createTavernComposerWindow.toString() + ')(window);(' + installTavernModuleBlobScope.toString() + ')(window);if(window.jQuery){window.$=window.jQuery=window.__dshTavernComposerWindow.jQuery;}\n' : '')
                + 'const installNodeCompatibility=' + installTavernNodeCompatibility.toString() + ';installNodeCompatibility(window);\n'
				+ 'for(const script of scripts){window.__dshTavernHelperSetCurrentScript(script.id);try{'
				+ 'if(script.system==="official-mvu"&&script.assetUrl){const loader=createMvuLoader({fetch:window.fetch.bind(window),evaluate:source=>loadModule(source,script.id,false,installComposer),onDiagnostic(diagnostic){parent.postMessage({type:"dsh-tavern-mvu-load-diagnostic",token,diagnostic},"*");},onState(state){parent.postMessage({type:"dsh-tavern-mvu-load-state",token,state},"*");}});'
				+ 'const retry=event=>{if(event.source===parent&&event.data?.token===token&&event.data.type==="dsh-tavern-mvu-reload")loader.retry();};'
				+ 'window.addEventListener("message",retry);window.addEventListener("pagehide",()=>loader.dispose(),{once:true});'
				+ 'try{await loader.load(new URL(script.assetUrl,document.baseURI).href);}finally{window.removeEventListener("message",retry);}}else await window.__dshTavernInitializationTiming.wait("companion-module",loadModule(script.content,script.id,' + (input && input.previewScope === true ? 'true' : 'false') + ',installComposer),script.id);'
				+ 'if(script.system==="official-mvu")await window.waitGlobalInitialized("Mvu");window.__dshTavernHelperSubscriptionsReady(script.id);'
				+ '}catch(error){window.__dshTavernHelperSubscriptionsFailed(script.id,error);if(script.system==="official-mvu")break;}}}catch(error){for(const script of scripts)window.__dshTavernHelperSubscriptionsFailed(script.id,error);}finally{window.__dshTavernResolveCompanionScriptsReady();}';
			// Start now: document.open() can remove deferred module tags before they run.
			const safeLoader = JSON.stringify(loaderSource).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
			return {
				head: '<script data-dsh-tavern-crypto>(' + installTavernCryptoSubtlePolyfill.toString() + ')(window);<\/script>'
                + tavernIconDependencies()
				+ tavernStaticAssetShim()
				+ tavernHelperScriptDependencies()
				+ '<script data-dsh-tavern-helper-script>' + bootstrap + '<\/script>',
				body: '<div id="extensions_settings2" hidden><select id="world_info_sort_order"><option value="13">自定义排序</option></select></div><div id="tavern_helper" hidden></div><script data-dsh-tavern-helper-loader>(' + startTavernHelperLoader.toString() + ')(' + safeLoader + ');<\/script>'
			};
        }

        function buildTavernHelperScriptDocument(input) {
			const parts = buildTavernHelperScriptParts(input);
			return '<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer">'
				+ '<meta http-equiv="Content-Security-Policy" content="default-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; script-src dsh-app://app/api/dsh-tavern/ \'unsafe-inline\' \'unsafe-eval\' https: http: data: blob:; connect-src dsh-app://app/api/dsh-tavern/ https: http: wss: data: blob:; img-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; style-src dsh-app://app/api/dsh-tavern/ \'unsafe-inline\' https: http:; object-src \'none\'; base-uri \'none\'; form-action \'none\'">'
				+ parts.head + '</head><body>' + parts.body + '</body></html>';
        }
