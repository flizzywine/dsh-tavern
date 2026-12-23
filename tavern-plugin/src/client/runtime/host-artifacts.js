		// `loaded` tells "not a Tavern session" apart from "the list has not arrived".
		const tavernSessionModes = { values: {}, stories: new Map(), listeners: new Set(), loaded: false };
		function publishSessionModes(items) {
			const next = {};
			const stories = new Map();
			(items || []).forEach(function (item) {
				next[item.sessionId] = item.mode || "story";
				stories.set(item.sessionId, { cardPath: item.cardPath, title: item.title || item.cardName });
			});
			tavernSessionModes.stories = stories;
			tavernSessionModes.values = next;
			tavernSessionModes.loaded = true;
			tavernSessionModes.listeners.forEach(function (listener) { listener(next); });
		}
		function publishSessionMode(sessionId, mode) {
			const next = Object.assign({}, tavernSessionModes.values, { [sessionId]: mode });
			tavernSessionModes.values = next;
			tavernSessionModes.listeners.forEach(function (listener) { listener(next); });
		}
		function useTavernSessionMode(sessionId) {
			const [values, setValues] = React.useState(tavernSessionModes.values);
			React.useEffect(function () {
				// The left panel publishes the modes, but on mobile it stays unmounted
				// until the drawer opens; fetch once here so header controls do not
				// wait for it. An unknown session still renders nothing.
				ensureTavernSessionModes();
				tavernSessionModes.listeners.add(setValues);
				return function () { tavernSessionModes.listeners.delete(setValues); };
			}, []);
			return values[sessionId] || "";
		}
		let tavernSessionModeRequest = null;
		function ensureTavernSessionModes() {
			if (tavernSessionModeRequest || tavernSessionModes.loaded) return;
			tavernSessionModeRequest = Promise.resolve()
				.then(function () { return rpc("listSessions"); })
				.then(function (result) { publishSessionModes(result && result.sessions); }, function () {})
				.then(function () { tavernSessionModeRequest = null; });
		}
		function escapeOpeningPreviewText(value) {
			return String(value || "")
				.replace(/&/g, "&amp;")
				.replace(/</g, "&lt;")
				.replace(/>/g, "&gt;")
				.replace(/\"/g, "&quot;")
				.replace(/'/g, "&#39;");
		}

		function isHtmlOpening(value) {
			return /<\/?[a-z][^>]*>/i.test(String(value || ""));
		}

		function tavernStaticAssetUrl(value) {
			const source = String(value || "");
			return /^https:\/\//i.test(source) ? "/api/dsh-tavern/static-assets?url=" + encodeURIComponent(source) + (/\.[cm]?js(?:[?#]|$)/i.test(source) ? "&host=3" : "") : source;
		}

		function rewriteTavernStaticMarkup(value) {
			function replace(_match, prefix, quote, url) { return prefix + quote + tavernStaticAssetUrl(url) + quote; }
			const rewritten = String(value || "")
				.replace(/(\b(?:src|poster)\s*=\s*)(["'])(https:\/\/[^"']+)\2/gi, replace)
				.replace(/(<link\b[^>]*\bhref\s*=\s*)(["'])(https:\/\/[^"']+)\2/gi, replace)
				.replace(/(\s(?:src|poster)\s*=\s*)(https:\/\/[^\s"'`<>]+)/gi, function (_match, prefix, url) { return prefix + '"' + tavernStaticAssetUrl(url) + '"'; })
				.replace(/(<link\b[^>]*\shref\s*=\s*)(https:\/\/[^\s"'`<>]+)/gi, function (_match, prefix, url) { return prefix + '"' + tavernStaticAssetUrl(url) + '"'; })
				.replace(/(url\(\s*)(?:(["'])(https:\/\/[^"']+)\2|(https:\/\/[^"')\s]+))(\s*\))/gi, function (_match, prefix, quote, quoted, bare, suffix) { quote = quote || ""; return prefix + quote + tavernStaticAssetUrl(quoted || bare) + quote + suffix; })
				.replace(/(\bfrom\s*|\bimport\s*)(["'])(https:\/\/[^"']+)\2/g, replace)
				.replace(/(\bimport\s*\(\s*)(["'])(https:\/\/[^"']+)\2/g, replace);
			// Media must retain native streaming/Range requests instead of the bounded whole-file cache.
			// Frames are navigations, not subresources: proxying would move the page to our
			// origin and break its relative assets, storage and postMessage origin checks.
			return rewritten.replace(/<(?:video|audio|source|iframe|frame)\b[^>]*>/gi, function (tag) {
				return tag.replace(/(\ssrc\s*=\s*)(["'])(\/api\/dsh-tavern\/static-assets\?url=([^"']+))\2/gi, function (_match, prefix, quote, proxy, url) {
					return prefix + quote + decodeURIComponent(url) + quote;
				});
			});
		}

        // @include modules/remote-document-loader.js

		function tavernStaticAssetShim() {
			// Detached CSS assignments emit no observed attribute mutation. Scan added
			// subtrees too, including descendants inserted through a DocumentFragment.
			return '<script data-dsh-tavern-static-cache>(function(){if(window.__dshTavernStaticAssetUrl)return;function proxy(value,base){var source=typeof base==="string"?String(value):String(value||"");if(base&&source.indexOf("/api/dsh-tavern/")!==0&&/^(?:\\.{1,2}\\/|\\/)/.test(source))source=new URL(source,base).href;if(/^https:\\/\\//i.test(source))source="/api/dsh-tavern/static-assets?url="+encodeURIComponent(source)+(typeof base==="string"||/\\.[cm]?js(?:[?#]|$)/i.test(source)?"&host=3":"");return typeof base==="string"&&source.indexOf("/api/dsh-tavern/")===0?new URL(source,document.baseURI).href:source;}function css(value){return String(value||"").replace(/url\\(\\s*(?:(["\\\'])(https:\\/\\/[^"\\\']+)\\1|(https:\\/\\/[^"\\\')\\s]+))\\s*\\)/gi,function(_,quote,quoted,bare){quote=quote||"";return "url("+quote+proxy(quoted||bare)+quote+")";});}window.__dshTavernStaticAssetUrl=proxy;function mirror(value){var m=/^https:\\/\\/raw\\.githubusercontent\\.com\\/([^\\/?#]+)\\/([^\\/?#]+)\\/([^\\/?#]+)\\/([^#]+)$/i.exec(String(value||""));return m&&m[3]!=="refs"?"https://cdn.jsdelivr.net/gh/"+m[1]+"/"+m[2]+"@"+m[3]+"/"+m[4]:"";}function watchMedia(node){if(!node||node.__dshTavernMirror)return;node.__dshTavernMirror=true;node.addEventListener("error",function(){var next=mirror(String(node.currentSrc||node.getAttribute("src")||""));if(next)node.src=next;});}var MediaType=window.HTMLMediaElement,mediaSrc=MediaType&&Object.getOwnPropertyDescriptor(MediaType.prototype,"src");if(mediaSrc&&mediaSrc.set&&mediaSrc.get){try{Object.defineProperty(MediaType.prototype,"src",{configurable:mediaSrc.configurable,enumerable:mediaSrc.enumerable,get:mediaSrc.get,set:function(value){if(mirror(value))watchMedia(this);return mediaSrc.set.call(this,value);}});}catch(e){}}var nativeSet=Element.prototype.setAttribute;Element.prototype.setAttribute=function(name,value){var key=String(name||"").toLowerCase(),tag=String(this.tagName||"").toLowerCase();if(key==="src"&&/^(video|audio)$/.test(tag)&&mirror(value))watchMedia(this);if(!(key==="src"&&/^(video|audio|source|iframe|frame)$/.test(tag))&&(key==="src"||key==="poster"||(key==="href"&&tag==="link"))&&/^https:\\/\\//i.test(String(value||"")))value=proxy(value);else if(key==="style")value=css(value);return nativeSet.call(this,name,value);};var nativeGet=Element.prototype.getAttribute,PROXY="/api/dsh-tavern/static-assets?url=";Element.prototype.getAttribute=function(name){var value=nativeGet.call(this,name);if(typeof value!=="string"||value.indexOf(PROXY)!==0)return value;var key=String(name||"").toLowerCase();if(key!=="src"&&key!=="poster"&&key!=="href")return value;var raw=value.slice(PROXY.length),amp=raw.indexOf("&");if(amp>=0)raw=raw.slice(0,amp);try{return decodeURIComponent(raw);}catch(e){return value;}};[["HTMLImageElement","src"],["HTMLScriptElement","src"],["HTMLVideoElement","poster"],["HTMLLinkElement","href"]].forEach(function(row){var Type=window[row[0]],descriptor=Type&&Object.getOwnPropertyDescriptor(Type.prototype,row[1]);if(!descriptor||!descriptor.set||!descriptor.get)return;try{Object.defineProperty(Type.prototype,row[1],{configurable:descriptor.configurable,enumerable:descriptor.enumerable,get:descriptor.get,set:function(value){return descriptor.set.call(this,proxy(value));}});}catch(e){}});if(window.CSSStyleDeclaration&&CSSStyleDeclaration.prototype.setProperty){var nativeProperty=CSSStyleDeclaration.prototype.setProperty;CSSStyleDeclaration.prototype.setProperty=function(name,value,priority){return nativeProperty.call(this,name,css(value),priority);};}function rewriteNode(node){if(!node||node.nodeType!==1)return;if(/^(video|audio)$/i.test(node.tagName)&&mirror(nativeGet.call(node,"src")))watchMedia(node);["src","poster"].forEach(function(name){if(name==="src"&&/^(video|audio|source|iframe|frame)$/i.test(node.tagName))return;var value=node.getAttribute&&nativeGet.call(node,name);if(/^https:\\/\\//i.test(String(value||"")))nativeSet.call(node,name,proxy(value));});if(String(node.tagName||"").toLowerCase()==="link"){var href=nativeGet.call(node,"href");if(/^https:\\/\\//i.test(String(href||"")))nativeSet.call(node,"href",proxy(href));}var style=node.getAttribute&&nativeGet.call(node,"style");if(style&&/https:\\/\\//i.test(style)){var next=css(style);if(next!==style)nativeSet.call(node,"style",next);}}new MutationObserver(function(records){records.forEach(function(record){if(record.type!=="childList"){rewriteNode(record.target);return;}Array.prototype.forEach.call(record.addedNodes,function(node){if(node.nodeType!==1)return;rewriteNode(node);Array.prototype.forEach.call(node.querySelectorAll("[src],[href],[poster],[style]"),rewriteNode);});});}).observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:["src","href","poster","style"]});})();<\/script>';
		}

		function tavernIconDependencies() {
			return '<link rel="stylesheet" data-dsh-tavern-icons href="/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css">';
		}

		const tavernHostStylesheetBridges = new WeakMap();
		function bundledTavernStylesheetHref(value) {
			const source = String(value || "");
			const href = source.split(/[?#]/)[0];
			const cdnjs = /^https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/[^/]+\/css\/all(?:\.min)?\.css$/i.test(href);
			const jsdelivr = /^https:\/\/(?:cdn|testingcf)\.jsdelivr\.net\/npm\/@fortawesome\/fontawesome-free@[^/]+\/css\/all(?:\.min)?\.css$/i.test(href);
			if (cdnjs || jsdelivr) return "/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css";
			return source;
		}

		function createTavernHostStylesheetBridge(options) {
			const hostWindow = options && options.window || window;
			let entry = tavernHostStylesheetBridges.get(hostWindow);
			if (entry) {
				entry.references += 1;
				return function () { release(); };
			}
			const Link = hostWindow && hostWindow.HTMLLinkElement;
			const prototype = Link && Link.prototype;
			const descriptor = prototype && Object.getOwnPropertyDescriptor(prototype, "href");
			if (!descriptor || descriptor.configurable === false || typeof descriptor.set !== "function") return function () {};
			const nativeSet = descriptor.set;
			const bridgedSet = function (value) { return nativeSet.call(this, bundledTavernStylesheetHref(value)); };
			Object.defineProperty(prototype, "href", Object.assign({}, descriptor, { set: bridgedSet }));
            // Trusted scripts use host jQuery to mount UI, while their own document
            // remains an iframe. Its icon stylesheet cannot style those host nodes.
            const hostDocument = hostWindow.document;
            let icons = null;
            if (hostDocument && hostDocument.head && hostDocument.createElement) {
                icons = hostDocument.createElement("link");
                icons.rel = "stylesheet";
                icons.setAttribute("data-dsh-tavern-host-icons", "");
                icons.href = "/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css";
                hostDocument.head.appendChild(icons);
            }
			entry = { prototype: prototype, descriptor: descriptor, bridgedSet: bridgedSet, references: 1, icons: icons };
			tavernHostStylesheetBridges.set(hostWindow, entry);
			function release() {
				if (!entry || entry.references <= 0) return;
				entry.references -= 1;
				if (entry.references > 0) return;
                if (entry.icons) entry.icons.remove();
				const current = Object.getOwnPropertyDescriptor(entry.prototype, "href");
				if (current && current.set === entry.bridgedSet) Object.defineProperty(entry.prototype, "href", entry.descriptor);
				tavernHostStylesheetBridges.delete(hostWindow);
			}
			return release;
		}

		function createTavernHostArtifactScope(options) {
            const hostDocument = options && options.document;
            const sessionId = String(options && options.sessionId || "");
            const legacyPhoneScriptIds = new Set(options?.legacyPhoneScriptIds || []);
            const roots = [hostDocument && hostDocument.head, hostDocument && hostDocument.body].filter(Boolean);
            const owned = new Map();
            const owners = hostDocument.__dshTavernArtifactOwners || (hostDocument.__dshTavernArtifactOwners = new WeakMap());
            const identity = {};
            const host = hostDocument.defaultView;
            // Keep the card's DOM searchable while it is absent from the shared
            // document. In particular, delayed callbacks query fixed IDs again.
            const parking = hostDocument.createElement ? hostDocument.createElement("html") : null;
            const parkingRoots = new Map();
            if (parking && typeof parking.appendChild === "function") for (const root of roots) {
                const container = hostDocument.createElement(root === hostDocument.head ? "head" : "body");
                parking.appendChild(container);
                parkingRoots.set(root, container);
            }
            let observer = null;
            function parkNode(node, previous) {
                previous.nextSibling = node.nextSibling;
                const container = parkingRoots.get(previous.root);
                if (container) container.appendChild(node);
                else previous.root.removeChild(node);
                previous.parked = true;
            }
            function ownerOf(node) {
                for (; node; node = node.parentNode) if (owners.has(node)) return owners.get(node);
                return null;
            }
            function park() {
                if (visible || disposed) return;
                // Park each node once per hidden period. A card that puts its node
                // back keeps it there (still hidden): taking it again would feed the
                // card's own observer, and the two would never let the page idle.
                for (const [node, previous] of owned) if (!previous.parked && parkingRoots.has(previous.root) && node.parentNode === previous.root) {
                    parkNode(node, previous);
                }
            }
            function setArtifactVisible(node, previous, show) {
                if (show === !previous.visibility) return;
                const stylesheet = node.tagName === "STYLE" || node.tagName === "LINK";
                const style = node.style;
                if (!show) {
                    previous.visibility = { disabled: node.disabled, hidden: node.hidden,
                        display: style?.getPropertyValue?.("display") || "", priority: style?.getPropertyPriority?.("display") || "" };
                    if (stylesheet) node.disabled = true;
                    else if (previous.body) {
                        node.hidden = true;
                        // Docked nodes stay under the dock and can have an explicit CSS display.
                        style?.setProperty?.("display", "none", "important");
                    }
                    return;
                }
                const original = previous.visibility;
                previous.visibility = null;
                if (stylesheet) node.disabled = original.disabled;
                else if (previous.body) {
                    node.hidden = original.hidden;
                    if (style?.getPropertyValue?.("display") === "none" && style.getPropertyPriority?.("display") === "important") {
                        style.setProperty("display", original.display, original.priority);
                    }
                }
            }
            function remember(node, root) {
                // Prose highlights belong to the host renderer, even if React mounts
                // them while a card frame is being initialized.
                if (owned.has(node) || owners.has(node) || node.hasAttribute?.("data-tavern-retained-frames")
                    || node.hasAttribute?.("data-dsh-tavern-text-colors")) return;
                owners.set(node, identity);
                created.add(node);
                node.setAttribute?.("data-dsh-tavern-host-artifact", "");
                if (sessionId && !node.getAttribute?.("data-dsh-tavern-card-app-session")) {
                    node.setAttribute?.("data-dsh-tavern-card-app-session", sessionId);
                }
                const previous = { body: root !== hostDocument.head,
                    root: root, nextSibling: node.nextSibling, parked: false, visibility: null };
                owned.set(node, previous);
                if (!visible) setArtifactVisible(node, previous, false);
            }
            let disposed = false, visible = options?.visible !== false;
            const created = new WeakSet();
            function forget(node) {
                const previous = owned.get(node);
                setArtifactVisible(node, previous, true);
                owned.delete(node);
                owners.delete(node);
                node.removeAttribute?.("data-dsh-tavern-host-artifact");
            }
            function collectLegacyArtifacts() {
                if (!legacyPhoneScriptIds.size) return;
                const prefixes = ["improved-phone-shadow-host-", "improved-phone-floating-button-"];
                const candidates = new Set(hostDocument.querySelectorAll?.(TAVERN_CARD_PHONE_HOST + ", " + TAVERN_CARD_PHONE_BUTTON) || []);
                for (const id of legacyPhoneScriptIds) for (const prefix of prefixes) {
                    const node = hostDocument.getElementById?.(prefix + id);
                    if (node) candidates.add(node);
                }
                for (const node of candidates) {
                    const prefix = prefixes.find(value => node.id.startsWith(value));
                    if (prefix && legacyPhoneScriptIds.has(node.id.slice(prefix.length))) rememberLegacy(node);
                }
                for (const id of ["auto-message-notification-container", "auto-message-notification-styles"]) {
                    rememberLegacy(hostDocument.getElementById?.(id));
                }
            }
            function rememberLegacy(node) {
                if (!node?.parentNode) return;
                const parentOwner = ownerOf(node.parentNode);
                if (parentOwner && parentOwner !== identity) return;
                const owner = node.getAttribute?.(TAVERN_CARD_PHONE_SESSION);
                // An unmarked legacy node can only be claimed by the foreground card.
                if (owner ? owner === sessionId : visible) remember(node, node.parentNode);
            }
            function captureCreated() {
                for (const root of roots) for (const node of root.childNodes) {
                    if (created.has(node)) remember(node, root);
                }
                for (const [node, previous] of owned) {
                    if (node.parentNode === previous.root || node.parentNode === parkingRoots.get(previous.root)) continue;
                    if (roots.includes(node.parentNode)) {
                        previous.root = node.parentNode;
                        previous.body = node.parentNode === hostDocument.body;
                        previous.parked = false;
                    } else if (!node.isConnected || node.ownerDocument !== hostDocument) forget(node);
                    // A dock can reparent a card node without changing who owns it.
                }
            }
            // The root exposed to card scripts is a proxy. Cards may keep
            // requesting the position an iframe already occupies on each load.
            function placeFrames(root, nodes, before) {
                if (disposed || !roots.includes(root) || !nodes.length || new Set(nodes).size !== nodes.length
                    || nodes.some(node => node?.localName !== "iframe" || node.parentNode !== root)
                    || (before !== null && before?.parentNode !== root)) return false;
                if (typeof root.moveBefore !== "function") {
                    return nodes.every((node, index) => node === before || node.nextSibling === (nodes[index + 1] || before));
                }
                // DOM insertion prepends by preserving order and treating an
                // existing first child in this batch as part of the input.
                while (before && nodes.includes(before)) before = before.nextSibling;
                for (let index = nodes.length - 1; index >= 0; index--) {
                    const node = nodes[index];
                    if (node.nextSibling !== before) root.moveBefore(node, before);
                    before = node;
                }
                return true;
            }
            function mutateRoots(targets, mutate) {
                const before = targets.map(root => [root, new Set(root.childNodes)]);
                try { return mutate(); }
                finally {
                    for (const [root, existing] of before) for (const node of Array.from(root.childNodes)) {
                        if (!existing.has(node)) { if (disposed) node.remove(); else remember(node, root); }
                    }
                    if (!disposed) { captureCreated(); park(); }
                }
            }
            if (host && host.MutationObserver) {
                observer = new host.MutationObserver(function () {
                    captureCreated();
                    park();
                });
                for (const root of [...roots, ...parkingRoots.values()]) observer.observe(root, { childList: true });
            }
            return Object.freeze({
                trackNode: function (node) {
                    created.add(node);
                    if (sessionId && node && typeof node.setAttribute === "function") {
                        node.setAttribute("data-dsh-tavern-card-app-session", sessionId);
                    }
                    return node;
                },
                findElementById: function (id) {
                    const node = hostDocument.getElementById(id);
                    if (node && (!ownerOf(node) || ownerOf(node) === identity)) return node;
                    if (node && hostDocument.querySelectorAll) {
                        const selector = "#" + String(id).replace(/([^\w-])/g, "\\$1");
                        try {
                            for (const candidate of hostDocument.querySelectorAll(selector)) {
                                if (!ownerOf(candidate) || ownerOf(candidate) === identity) return candidate;
                            }
                        } catch (_) {}
                    }
                    if (!disposed && parking) for (const parked of parking.querySelectorAll('[id]')) {
                        if (parked.id === id && ownerOf(parked) === identity) return parked;
                    }
                    return null;
                },
                mutateRoot: function (root, method, args, mutate) {
                    const many = method === "append" || method === "prepend";
                    const before = method === "prepend" ? root.firstChild
                        : method === "insertBefore" ? args[1] ?? null : null;
                    const one = (method === "appendChild" && args.length > 0) || (method === "insertBefore" && args.length > 1);
                    if ((many || one) && placeFrames(root, many ? args : [args[0]], before)) return one ? args[0] : undefined;
                    return mutateRoots([root], mutate);
                },
                // Scope the mounting operation, not the whole asynchronous import.
                // Other conversations and the app can render while that import waits.
                bindJQuery: function (jquery) {
                    const wrappers = new WeakMap();
                    const mutations = new Set(["append", "prepend", "before", "after", "appendTo", "prependTo", "insertBefore", "insertAfter", "replaceWith", "replaceAll", "html"]);
                    const removals = new Set(["remove", "detach", "empty"]);
                    const insertions = new Set(["append", "prepend", "before", "after"]);
                    const transfers = new Set(["appendTo", "prependTo", "insertBefore", "insertAfter"]);
                    const hostNode = Symbol.for("dsh-tavern.hostNode");
                    function select(selector, context, result) {
                        result = result.filter(function () { const owner = ownerOf(this); return !owner || owner === identity; });
                        if (!parking || disposed) return result;
                        const contexts = context == null ? [hostDocument] : context.jquery ? context.toArray() : [context];
                        for (const root of contexts) {
                            const container = root === hostDocument ? parking : parkingRoots.get(root);
                            if (container) result = result.add(jquery(container).find(selector).filter(function () { return ownerOf(this) === identity; }));
                        }
                        return result;
                    }
                    function wrap(value) {
                        if (!value || !value.jquery) return value;
                        if (wrappers.has(value)) return wrappers.get(value);
                        const proxy = new Proxy(value, { get(target, key) {
                            const method = target[key];
                            if (typeof method !== "function" || key === "constructor") return method;
                            return function () {
                                if (target.length === 1 && insertions.has(key)) {
                                    const node = target[0];
                                    const root = key === "append" || key === "prepend" ? node : node.parentNode;
                                    const before = key === "prepend" ? root.firstChild
                                        : key === "before" ? node : key === "after" ? node.nextSibling : null;
                                    const nodes = Array.from(arguments).flatMap(value => value?.jquery ? value.toArray() : value);
                                    if (placeFrames(root, nodes, before)) return proxy;
                                }
                                if (transfers.has(key) && target.length && target[0].localName === "iframe") {
                                    const destination = jquery(arguments[0]?.[hostNode] || arguments[0]);
                                    if (destination.length === 1) {
                                        const node = destination[0];
                                        const root = key === "appendTo" || key === "prependTo" ? node : node.parentNode;
                                        const before = key === "prependTo" ? root.firstChild
                                            : key === "insertBefore" ? node : key === "insertAfter" ? node.nextSibling : null;
                                        const nodes = target.toArray();
                                        if (placeFrames(root, nodes, before)) return wrap(target.pushStack(nodes));
                                    }
                                }
                                const mutate = () => method.apply(target, arguments);
                                let result = mutations.has(key) || removals.has(key)
                                    ? mutateRoots(roots, mutate) : mutate();
                                if (key === "find" && typeof arguments[0] === "string") result = select(arguments[0], target, result);
                                return wrap(result);
                            };
                        } });
                        wrappers.set(value, proxy); wrappers.set(proxy, proxy);
                        return proxy;
                    }
                    return new Proxy(jquery, { apply(target, receiver, args) {
                        let result = Reflect.apply(target, receiver, args);
                        if (typeof args[0] === "string" && !args[0].trim().startsWith("<")) result = select(args[0], args[1], result);
                        return wrap(result);
                    } });
                },
                setVisible: function (next) {
                    if (disposed || visible === next) return;
                    captureCreated();
                    collectLegacyArtifacts();
                    visible = next;
                    for (const [node, previous] of owned) {
                        // Hidden nodes still match the fixed IDs used by card scripts
                        // to detect an existing panel. Remove inactive artifacts from
                        // the shared document so another conversation can initialize.
                        // Use native DOM removal: jQuery.remove() discards handlers.
                        if (!next && parkingRoots.has(previous.root) && node.parentNode === previous.root) {
                            parkNode(node, previous);
                        }
                        setArtifactVisible(node, previous, next);
                    }
                    if (next) for (const [node, previous] of Array.from(owned).reverse()) {
                        if (!previous.parked) continue;
                        previous.parked = false;
                        if (node.parentNode && node.parentNode !== parkingRoots.get(previous.root)) continue;
                        if (previous.nextSibling && previous.nextSibling.parentNode === previous.root) {
                            previous.root.insertBefore(node, previous.nextSibling);
                        } else previous.root.append(node);
                    }
                },
                dispose: function () {
                    if (disposed) return;
                    captureCreated();
                    collectLegacyArtifacts();
                    disposed = true;
                    if (observer) observer.disconnect();
                    for (const node of owned.keys()) {
                        if (typeof node.remove === "function") node.remove();
                        else if (node.parentNode && typeof node.parentNode.removeChild === "function") node.parentNode.removeChild(node);
                        forget(node);
                    }
                }
            });
        }

		const TAVERN_CARD_PHONE_HOST = '[id^="improved-phone-shadow-host-"]';
		const TAVERN_CARD_PHONE_BUTTON = '[id^="improved-phone-floating-button-"]';
		const TAVERN_CARD_PHONE_PARKING = '[data-dsh-tavern-card-app-parking]';
		const TAVERN_CARD_PHONE_SESSION = 'data-dsh-tavern-card-app-session';
		const TAVERN_CARD_PHONE_CSS = '/api/dsh-tavern/vendor/runtime-assets/fontawesome/css/all.min.css';
		const TAVERN_CARD_PHONE_FONTS = '/api/dsh-tavern/vendor/runtime-assets/fontawesome/webfonts/';
		let tavernCardIconCssPromise = null;
		function loadTavernCardIconCss() {
			if (!tavernCardIconCssPromise) tavernCardIconCssPromise = window.fetch(TAVERN_CARD_PHONE_CSS).then(function (response) {
				if (!response.ok) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("hostArtifacts.76e24175", { p0: String(response.status) }) : ("人物卡图标样式加载失败（HTTP " + String(response.status) + "）")));
				return response.text();
			}).then(function (css) {
				return String(css).replace(/url\((['"]?)\.\.\/webfonts\//g, "url($1" + TAVERN_CARD_PHONE_FONTS);
			}).catch(function (error) {
				tavernCardIconCssPromise = null;
				throw error;
			});
			return tavernCardIconCssPromise;
		}
		function ensureTavernCardIconFonts(hostDocument) {
			if (!hostDocument || !hostDocument.head || typeof hostDocument.createElement !== "function") return;
			if (hostDocument.querySelector && hostDocument.querySelector('style[data-dsh-tavern-card-app-fonts]')) return;
			const fonts = hostDocument.createElement("style");
			fonts.setAttribute("data-dsh-tavern-card-app-fonts", "fontawesome");
			fonts.textContent = '@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:900;font-display:block;src:url("' + TAVERN_CARD_PHONE_FONTS + 'fa-solid-900.woff2") format("woff2")}\n'
				+ '@font-face{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:400;font-display:block;src:url("' + TAVERN_CARD_PHONE_FONTS + 'fa-regular-400.woff2") format("woff2")}\n'
				+ '@font-face{font-family:"Font Awesome 6 Brands";font-style:normal;font-weight:400;font-display:block;src:url("' + TAVERN_CARD_PHONE_FONTS + 'fa-brands-400.woff2") format("woff2")}';
			hostDocument.head.appendChild(fonts);
		}
		function ensureTavernCardAppParking(hostDocument) {
			if (!hostDocument || !hostDocument.body || typeof hostDocument.createElement !== "function") return null;
			let parking = hostDocument.querySelector && hostDocument.querySelector(TAVERN_CARD_PHONE_PARKING);
			if (parking) return parking;
			parking = hostDocument.createElement("div");
			parking.setAttribute("data-dsh-tavern-card-app-parking", "");
			parking.setAttribute("aria-hidden", "true");
			parking.hidden = true;
			hostDocument.body.appendChild(parking);
			return parking;
		}
		function createTavernCardAppPresence(options) {
			const hostWindow = options && options.window || window;
			const notify = options && typeof options.onChange === "function" ? options.onChange : function () {};
			const listeners = new Set();
			const schedule = options && options.setTimeout || (typeof hostWindow.setTimeout === "function" ? hostWindow.setTimeout.bind(hostWindow) : function () { return null; });
			const cancel = options && options.clearTimeout || (typeof hostWindow.clearTimeout === "function" ? hostWindow.clearTimeout.bind(hostWindow) : function () {});
			const graceMs = Math.max(0, Number(options && options.graceMs) || 5000);
			let timer = null;
			let disposed = false;
			let state = Object.freeze({ visible: false, attached: false, recovering: false, expanded: false });
			function publish(next) {
				state = Object.freeze(next);
				notify(state);
				listeners.forEach(function (listener) { listener(); });
			}
			function cancelPending() { if (timer !== null) { cancel(timer); timer = null; } }
			function change(attached, details) {
				if (disposed) return;
				if (attached) {
					cancelPending();
					const expanded = details && typeof details.expanded === "boolean" ? details.expanded : true;
					if (state.visible && state.attached && !state.recovering && state.expanded === expanded) return;
					publish({ visible: true, attached: true, recovering: false, expanded: expanded });
					return;
				}
				if (!state.visible || state.recovering) return;
				publish({ visible: true, attached: false, recovering: true, expanded: false });
				timer = schedule(function () {
					timer = null;
					if (disposed || state.attached) return;
					publish({ visible: false, attached: false, recovering: false, expanded: false });
				}, graceMs);
			}
			return Object.freeze({
				change: change,
				inspect: function () { return state; },
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
				dispose: function () { disposed = true; cancelPending(); listeners.clear(); }
			});
		}
		function createTavernCardAppDock(options) {
			const hostDocument = options && options.document || document;
			const slot = options && options.slot;
			const sessionId = String(options && options.sessionId || "");
			let active = !options || options.active !== false;
			const loadIconCss = options && options.loadIconCss || loadTavernCardIconCss;
			const notify = options && typeof options.onChange === "function" ? options.onChange : function () {};
			const triggerScriptButton = options && typeof options.triggerButton === "function"
				? options.triggerButton
				: function (targetSessionId, scriptId, buttonName) {
					const win = hostDocument && hostDocument.defaultView;
					return win && typeof win.__dshTavernTriggerScriptButton === "function"
						? win.__dshTavernTriggerScriptButton(targetSessionId, scriptId, buttonName)
						: Promise.reject(new Error((globalThis.__dshTavernT?.("hostArtifacts.ca167cc9") ?? "人物卡脚本按钮入口不可用")));
				};
			const Mutation = options && Object.prototype.hasOwnProperty.call(options, "MutationObserver") ? options.MutationObserver : (hostDocument.defaultView && hostDocument.defaultView.MutationObserver);
			const Resize = options && Object.prototype.hasOwnProperty.call(options, "ResizeObserver") ? options.ResizeObserver : (hostDocument.defaultView && hostDocument.defaultView.ResizeObserver);
			let attached = null;
			let attachedScriptId = "";
			let expanded = false;
			let originalParent = null;
			let originalNext = null;
			let originalStyle = null;
			let floatingButton = null;
			let floatingDisplay = null;
			let mutationObserver = null;
			let shadowObserver = null;
			let resizeObserver = null;
			const candidateObservers = new Map();
			let mutating = false;
			let disposed = false;
			if (slot && slot.setAttribute) slot.setAttribute("data-dsh-tavern-card-app-dock-slot", "");

			function isForegroundSession() {
				if (!active) return false;
				const win = hostDocument && hostDocument.defaultView;
				const selected = String(win && win.__dshTavernSelectedSessionId || "");
				return !selected || !sessionId || selected === sessionId;
			}

			function inOtherDockSlot(node) {
				for (let cursor = node && node.parentNode; cursor; cursor = cursor.parentNode) {
					if (cursor === slot) return false;
					if (cursor.hasAttribute && cursor.hasAttribute("data-dsh-tavern-card-app-dock-slot")) return true;
				}
				return false;
			}

			function canOwnNode(node) {
				if (!node || inOtherDockSlot(node)) return false;
				const ownerSessionId = String(node.getAttribute && node.getAttribute(TAVERN_CARD_PHONE_SESSION) || "");
				if (ownerSessionId && sessionId) return ownerSessionId === sessionId;
				if (ownerSessionId && !sessionId) return false;
				return isForegroundSession();
			}

			function findPhoneButton(scriptId) {
				if (!hostDocument || typeof hostDocument.querySelectorAll !== "function") {
					const single = scriptId && hostDocument && typeof hostDocument.getElementById === "function"
						? hostDocument.getElementById("improved-phone-floating-button-" + scriptId)
						: (hostDocument && typeof hostDocument.querySelector === "function" ? hostDocument.querySelector(TAVERN_CARD_PHONE_BUTTON) : null);
					return canOwnNode(single) ? single : null;
				}
				const buttons = hostDocument.querySelectorAll(TAVERN_CARD_PHONE_BUTTON);
				let fallback = null;
				for (let index = 0; index < buttons.length; index += 1) {
					const button = buttons[index];
					if (!canOwnNode(button)) continue;
					if (scriptId && button.id === "improved-phone-floating-button-" + scriptId) return button;
					if (!scriptId && !fallback) fallback = button;
				}
				return fallback;
			}

			function phoneWrapperOf(host) {
				const root = host && host.shadowRoot;
				return root && typeof root.querySelector === "function" ? root.querySelector(".phone-wrapper") : null;
			}

			function hasPhoneLayout(host) {
				return Boolean(phoneWrapperOf(host));
			}

			function isPhoneWrapperVisible(host) {
				const wrapper = phoneWrapperOf(host);
				if (!wrapper || wrapper.hidden === true) return false;
				if (wrapper.style && wrapper.style.display === "none") return false;
				const win = hostDocument && hostDocument.defaultView;
				if (win && typeof win.getComputedStyle === "function") {
					try { if (win.getComputedStyle(wrapper).display === "none") return false; } catch (_) {}
				}
				return true;
			}

			function resolvePhoneScriptId(host) {
				const hostId = String(host && host.id || "");
				if (hostId.indexOf("improved-phone-shadow-host-") === 0) return hostId.slice("improved-phone-shadow-host-".length);
				const root = host && host.shadowRoot;
				const tagged = root && typeof root.querySelector === "function" ? root.querySelector("[script_id]") : null;
				return String(tagged && tagged.getAttribute && tagged.getAttribute("script_id") || "");
			}

			function clearCandidateObserver(host) {
				const entry = candidateObservers.get(host);
				if (entry) {
					if (entry.observer) entry.observer.disconnect();
					if (entry.timer && hostDocument.defaultView && typeof hostDocument.defaultView.clearTimeout === "function") {
						hostDocument.defaultView.clearTimeout(entry.timer);
					}
				}
				candidateObservers.delete(host);
			}

			function watchCandidate(host) {
				if (!host || candidateObservers.has(host)) return;
				if (host.shadowRoot && typeof Mutation === "function") {
					const observer = new Mutation(function () {
						if (hasPhoneLayout(host)) { clearCandidateObserver(host); scan(); }
					});
					observer.observe(host.shadowRoot, { childList: true, subtree: true });
					candidateObservers.set(host, { observer: observer, timer: null });
					return;
				}
				const win = hostDocument && hostDocument.defaultView;
				if (win && typeof win.setTimeout === "function") {
					const entry = { observer: null, timer: null };
					let attempts = 0;
					const poll = function () {
						entry.timer = null;
						if (disposed || attached || !host.isConnected) { clearCandidateObserver(host); return; }
						if (hasPhoneLayout(host)) { clearCandidateObserver(host); scan(); return; }
						if (host.shadowRoot && typeof Mutation === "function") { clearCandidateObserver(host); watchCandidate(host); return; }
						if (++attempts < 20) entry.timer = win.setTimeout(poll, 50);
						else clearCandidateObserver(host);
					};
					entry.timer = win.setTimeout(poll, 25);
					candidateObservers.set(host, entry);
				}
			}

			function installShadowDependencies(host) {
				const root = host && host.shadowRoot;
				if (!root) return false;
				const staleIcons = typeof root.querySelectorAll === "function"
					? Array.from(root.querySelectorAll('link[href*="font-awesome"], link[href*="fontawesome"], link[data-dsh-tavern-card-app-icons], style[data-dsh-tavern-card-app-icons]'))
					: [];
				const icons = root.ownerDocument.createElement("style");
				icons.setAttribute("data-dsh-tavern-card-app-icons", "fontawesome");
				root.appendChild(icons);
				staleIcons.forEach(function (item) { if (item && item !== icons && typeof item.remove === "function") item.remove(); });
				Promise.resolve(loadIconCss()).then(function (css) {
					if (icons.isConnected === false) return;
					icons.textContent = String(css || "");
				}).catch(function (error) { console.warn("人物卡图标样式加载失败", error); });
				let layout = root.querySelector('[data-dsh-tavern-card-app-layout]');
				if (!layout) {
					layout = root.ownerDocument.createElement("style");
					layout.setAttribute("data-dsh-tavern-card-app-layout", "phone");
					layout.layoutStyle = true;
					layout.textContent = '.phone-wrapper{position:absolute!important;top:10px!important;left:50%!important;right:auto!important;transform:translateX(-50%) scale(var(--dsh-tavern-card-app-scale,1))!important;transform-origin:top center!important}.phone-drag-btn,.phone-charm{display:none!important}'
						// the page rule does not reach into this shadow root.
						+ '*{scrollbar-width:none!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}';
					root.appendChild(layout);
				}
				return true;
			}

			function clearShadowObserver() {
				if (shadowObserver) shadowObserver.disconnect();
				shadowObserver = null;
			}

			function setSlotCollapsed(collapsed) {
				if (!slot) return;
				if (collapsed) { if (slot.setAttribute) slot.setAttribute("data-collapsed", "true"); }
				else if (slot.removeAttribute) slot.removeAttribute("data-collapsed");
			}

			function resize() {
				if (!attached) return;
				if (!expanded) {
					attached.style.height = "0px";
					setSlotCollapsed(true);
					return;
				}
				setSlotCollapsed(false);
				const available = Math.max(240, Number(slot && slot.clientWidth) || 384) - 24;
				const scale = Math.min(1, available / 360);
				attached.style.setProperty("--dsh-tavern-card-app-scale", String(scale));
				attached.style.height = String(Math.ceil(620 * scale)) + "px";
			}

			function syncExpanded(forceNotify) {
				if (!attached) return;
				const nextExpanded = isPhoneWrapperVisible(attached);
				const changed = nextExpanded !== expanded;
				expanded = nextExpanded;
				resize();
				if (changed || forceNotify) notify(true, { expanded: expanded });
			}

			function attach(host) {
				if (!host || host === attached || mutating) return false;
				if (!isForegroundSession() || !canOwnNode(host)) return false;
				if (!hasPhoneLayout(host)) { watchCandidate(host); return false; }
				clearCandidateObserver(host);
				const prevMutating = mutating;
				mutating = true;
				try {
					if (attached) detach("restore");
					attached = host;
					attachedScriptId = resolvePhoneScriptId(host);
					if (sessionId && host.setAttribute) host.setAttribute(TAVERN_CARD_PHONE_SESSION, sessionId);
					originalParent = host.parentNode;
					originalNext = host.nextSibling;
					originalStyle = host.getAttribute && host.getAttribute("style");
					slot.appendChild(host);
					ensureTavernCardIconFonts(hostDocument);
					if (!installShadowDependencies(host)) { detach("restore"); return false; }
					if (host.hidden === true) host.hidden = false;
					if (host.style && host.style.display === "none") host.style.display = "";
					host.style.position = "relative";
					host.style.inset = "auto";
					host.style.zIndex = "auto";
					host.style.width = "100%";
					host.style.overflow = "hidden";
					floatingButton = findPhoneButton(attachedScriptId);
					if (floatingButton) {
						floatingDisplay = floatingButton.style.display;
						floatingButton.style.display = "none";
					}
					if (typeof Mutation === "function" && host.shadowRoot) {
						shadowObserver = new Mutation(function () { syncExpanded(false); });
						shadowObserver.observe(host.shadowRoot, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "hidden", "class"] });
					}
					syncExpanded(true);
					return true;
				} finally {
					mutating = prevMutating;
				}
			}

			function detach(destination) {
				if (!attached) return;
				const prevMutating = mutating;
				mutating = true;
				try {
					const host = attached;
					clearShadowObserver();
					attached = null;
					attachedScriptId = "";
					expanded = false;
					setSlotCollapsed(false);
					// Runtime teardown may remove the host before our observer runs.
					const placement = host.isConnected === false ? null : destination;
					if (placement === "restore") {
						if (originalStyle === null) host.removeAttribute("style");
						else host.setAttribute("style", originalStyle);
						if (originalParent) {
							if (originalNext?.parentNode === originalParent) originalParent.insertBefore(host, originalNext);
							else originalParent.appendChild(host);
						}
					} else if (placement === "park") {
						const parking = ensureTavernCardAppParking(hostDocument);
						if (parking) parking.appendChild(host);
						else host.style.display = "none";
					}
					if (floatingButton) floatingButton.style.display = placement === "park" ? "none" : floatingDisplay;
					originalParent = null; originalNext = null; originalStyle = null; floatingButton = null; floatingDisplay = null;
					notify(false);
				} finally {
					mutating = prevMutating;
				}
			}

			function scan() {
				if (disposed || attached || !isForegroundSession()) return;
				const hosts = hostDocument.querySelectorAll(TAVERN_CARD_PHONE_HOST);
				for (let index = 0; index < hosts.length; index += 1) if (attach(hosts[index])) break;
			}

			// a phone host can only arrive in added nodes. Look there, not through
			// the whole document on every mutation (the id-prefix selector walked ~23k elements per stage page turn).
			function added(mutations) {
				for (let i = 0; i < mutations.length; i += 1) {
					const nodes = mutations[i].addedNodes || [];
					for (let j = 0; j < nodes.length; j += 1) {
						const node = nodes[j];
						if (node.nodeType !== 1) continue;
						if (String(node.id || "").indexOf("improved-phone-shadow-host-") === 0) return true;
						if (typeof node.querySelector === "function" && node.querySelector(TAVERN_CARD_PHONE_HOST)) return true;
					}
				}
				return false;
			}

			scan();
			if (typeof Mutation === "function" && hostDocument.body) {
				mutationObserver = new Mutation(function (mutations) {
					if (mutating || disposed) return;
					const lost = attached?.isConnected === false;
					if (lost) detach();
					if (!attached && (lost || !mutations || added(mutations))) scan();
				});
				mutationObserver.observe(hostDocument.body, { childList: true, subtree: true });
			}
			if (typeof Resize === "function" && slot) {
				resizeObserver = new Resize(resize);
				resizeObserver.observe(slot);
			}
			function trigger(buttonName) {
				const scriptId = attachedScriptId || resolvePhoneScriptId(attached);
				if (!scriptId) return Promise.reject(new Error((globalThis.__dshTavernT?.("hostArtifacts.a866dda6") ?? "未找到外置手机脚本标识")));
				const ownerSessionId = (attached && attached.getAttribute && attached.getAttribute(TAVERN_CARD_PHONE_SESSION)) || sessionId;
				return Promise.resolve(triggerScriptButton(ownerSessionId, scriptId, buttonName));
			}
			function open() {
				if (!attached) scan();
				if (!attached) {
					const button = findPhoneButton("");
					if (button && typeof button.click === "function") button.click();
					return;
				}
				if (isPhoneWrapperVisible(attached)) { syncExpanded(false); return; }
				const button = floatingButton || findPhoneButton(attachedScriptId);
				if (button && typeof button.click === "function") {
					button.click();
					syncExpanded(false);
					// Reactive UIs render later; a second toggle would undo this click.
					return;
				}
				trigger((globalThis.__dshTavernT?.("common.9c01ad09") ?? "手机")).then(function () { syncExpanded(false); }, function () {
					const wrapper = phoneWrapperOf(attached);
					if (wrapper && wrapper.style && wrapper.style.display === "none") {
						wrapper.style.display = "";
						syncExpanded(false);
					}
				});
			}
			function close() {
				if (!attached || !isPhoneWrapperVisible(attached)) return;
				const closeBtn = attached.shadowRoot && typeof attached.shadowRoot.querySelector === "function" ? attached.shadowRoot.querySelector(".phone-close-btn") : null;
				if (closeBtn && typeof closeBtn.click === "function") {
					closeBtn.click();
					syncExpanded(false);
					// The shadow observer will pick up asynchronous v-show updates.
					return;
				}
				trigger((globalThis.__dshTavernT?.("common.9c01ad09") ?? "手机")).then(function () { syncExpanded(false); }, function () {
					const wrapper = phoneWrapperOf(attached);
					if (wrapper && wrapper.style) {
						wrapper.style.display = "none";
						syncExpanded(false);
					}
				});
			}
			function toggle() {
				if (!attached) { open(); return; }
				if (isPhoneWrapperVisible(attached)) close();
				else open();
			}
			function setActive(nextActive) {
				const next = nextActive !== false;
				if (active === next) {
					if (next && !attached) scan();
					return;
				}
				active = next;
				if (!active || disposed) return;
				if (attached) {
					if (attached.isConnected === false) {
						detach();
						scan();
						return;
					}
					if (attached.hidden === true && isForegroundSession()) attached.hidden = false;
					syncExpanded(true);
					return;
				}
				scan();
			}
			return Object.freeze({
				setActive: setActive,
				open: open,
				close: close,
				toggle: toggle,
				trigger: function (name) { return trigger(name).catch(function () {}); },
				inspect: function () { return { attached: Boolean(attached), expanded: Boolean(attached && expanded), scriptId: attachedScriptId }; },
				dispose: function () {
					disposed = true;
					clearShadowObserver();
					if (mutationObserver) mutationObserver.disconnect();
					if (resizeObserver) resizeObserver.disconnect();
					Array.from(candidateObservers.keys()).forEach(clearCandidateObserver);
					detach("park");
					if (slot && slot.removeAttribute) slot.removeAttribute("data-dsh-tavern-card-app-dock-slot");
				}
			});
		}
