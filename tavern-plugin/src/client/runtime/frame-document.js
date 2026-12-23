		function tavernHelperMessageDependencies() {
			return tavernIconDependencies()
				+ '<script data-dsh-tavern-helper-dependency="tailwind" src="/api/dsh-tavern/vendor/runtime-assets/tailwind/index.global.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="jquery" src="/api/dsh-tavern/vendor/runtime-assets/jquery/jquery.min.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="jquery-ui" src="/api/dsh-tavern/vendor/runtime-assets/jquery-ui/jquery-ui.min.js"><\/script>'
				+ '<link rel="stylesheet" data-dsh-tavern-helper-dependency="jquery-ui-theme" href="/api/dsh-tavern/vendor/runtime-assets/jquery-ui/themes/base/theme.min.css">'
				+ '<script data-dsh-tavern-helper-dependency="jquery-ui-touch-punch" src="/api/dsh-tavern/vendor/runtime-assets/jquery-ui-touch-punch/jquery.ui.touch-punch.min.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="vue" src="/api/dsh-tavern/vendor/runtime-assets/vue/vue.runtime.global.prod.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="vue-router" src="/api/dsh-tavern/vendor/runtime-assets/vue-router/vue-router.global.prod.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="lodash" src="/api/dsh-tavern/vendor/runtime-assets/lodash/lodash.min.js"><\/script>'
                + '<script data-dsh-tavern-helper-dependency="marked" src="/api/dsh-tavern/vendor/runtime-assets/marked/marked.umd.js"><\/script>';
		}

		function tavernHelperScriptDependencies() {
			return '<script data-dsh-tavern-helper-dependency="vue" src="/api/dsh-tavern/vendor/runtime-assets/vue/vue.runtime.global.prod.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="vue-router" src="/api/dsh-tavern/vendor/runtime-assets/vue-router/vue-router.global.prod.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="jquery" src="/api/dsh-tavern/vendor/runtime-assets/jquery/jquery.min.js"><\/script>'
				+ '<script data-dsh-tavern-helper-dependency="lodash" src="/api/dsh-tavern/vendor/runtime-assets/lodash/lodash.min.js"><\/script>'
                + '<script data-dsh-tavern-helper-dependency="marked" src="/api/dsh-tavern/vendor/runtime-assets/marked/marked.umd.js"><\/script>';
		}

		const SILLYTAVERN_CSS_COMPAT = Object.freeze({
			version: "1.18.0",
			revision: "8172dcd0ee672d3cd9a5e5f7af134f91a45cd2b8",
			styles: Object.freeze([
				"webfonts/NotoSans/stylesheet.css",
				"webfonts/NotoSansMono/stylesheet.css",
				"css/fontawesome.min.css",
				"css/solid.min.css",
				"css/brands.min.css",
				"css/jquery-ui.min.css",
				"css/bright.min.css",
				"css/cropper.min.css",
				"css/toastr.min.css",
				"css/select2.min.css",
				"style.css",
				"css/st-tailwind.css",
				"css/rm-groups.css",
				"css/group-avatars.css",
				"css/toggle-dependent.css",
				"css/world-info.css",
				"css/extensions-panel.css",
				"css/select2-overrides.css",
				"css/mobile-styles.css",
				"css/macros.css"
			])
		});

		// hostSized: the host gives the frame its size (a stage card page); its roots stay the frame's own height, so a page
		// laid out on a viewport-sized root (html, body { height: 100% }, centred with top: 50%) is laid out in the frame.
		function sillyTavernCssCompatibilityDependencies(sizing, hostSized) {
			const base = "https://cdn.jsdelivr.net/gh/SillyTavern/SillyTavern@" + SILLYTAVERN_CSS_COMPAT.revision + "/public/";
			const links = SILLYTAVERN_CSS_COMPAT.styles.map(function (path, index) {
				return '<link rel="stylesheet" data-dsh-sillytavern-css-compat="' + SILLYTAVERN_CSS_COMPAT.version + '" data-dsh-sillytavern-css-index="' + index + '" href="' + tavernStaticAssetUrl(base + path) + '">';
			}).join("");
			// Transparent frames use the embedder's color scheme, not ST's pale text/shadow defaults.
			// Keep these as overridable variables so explicit card and user themes still win.
			return links + '<style data-dsh-sillytavern-iframe-adapter>@layer dsh-tavern-base,theme,base,components,utilities;:root{--SmartThemeBodyColor:CanvasText;--shadowWidth:0}html,body{box-sizing:border-box!important;margin:0!important;padding:0!important;width:100%!important;min-width:0!important;max-width:none!important;' + (hostSized ? '' : 'height:auto!important;min-height:0!important;' + (sizing && sizing.mode !== "content" ? "" : "overflow:visible!important;")) + 'background:transparent!important}body{position:static!important;display:block!important;color-scheme:inherit}body:before,body:after{pointer-events:none}@layer dsh-tavern-base{img,video,svg,canvas{max-width:100%;height:auto}}</style>';
		}


		const TAVERN_DEFAULT_AVATAR_URL = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2232%22%20fill%3D%22%23d8dee9%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2224%22%20r%3D%2211%22%20fill%3D%22%238896ab%22%2F%3E%3Cpath%20d%3D%22M14%2054c2-11%2010-16%2018-16s16%205%2018%2016%22%20fill%3D%22%238896ab%22%2F%3E%3C%2Fsvg%3E";
		function validTavernAvatarUrl(value) {
			if (typeof value !== "string") return "";
			const trimmed = value.trim();
			if (!trimmed || trimmed.toLowerCase() === "none" || trimmed.includes("{{")) return "";
			return /^(?:\/|https?:\/\/|data:|blob:)/i.test(trimmed) ? trimmed : "";
		}
		function resolveTavernFrameAvatar(kind, ctx) {
			const state = ctx && typeof ctx === "object" ? ctx : {};
			const candidates = kind === "user"
				? [state.userAvatarPath, state.userAvatar, state.user_avatar, state.playerPersona && state.playerPersona.avatarUrl, state.playerPersona && state.playerPersona.avatar]
				: [state.charAvatarPath, state.characterAvatar, state.charAvatar, state.char_avatar, state.character && state.character.avatarUrl, state.character && state.character.imageUrl, state.character && state.character.avatar];
			for (const candidate of candidates) {
				const valid = validTavernAvatarUrl(candidate);
				if (valid) return valid;
			}
			return TAVERN_DEFAULT_AVATAR_URL;
		}
		function replaceTavernFrameAvatarMacros(source, ctx) {
			const text = String(source || "");
			const macroRe = /\{\{\s*(userAvatarPath|charAvatarPath|user_avatar|char_avatar)\s*\}\}/gi;
			if (!macroRe.test(text)) return text;
			macroRe.lastIndex = 0;
			const userUrl = resolveTavernFrameAvatar("user", ctx);
			const charUrl = resolveTavernFrameAvatar("char", ctx);
			const replaceSegment = function (segment) {
				return segment.replace(macroRe, function (_match, name) {
					const lower = String(name || "").toLowerCase();
					return lower === "useravatarpath" || lower === "user_avatar" ? userUrl : charUrl;
				});
			};
			if (!/<script\b/i.test(text)) return replaceSegment(text);
			const scriptBlock = /(<script\b(?:[^>"']|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/script\s*>)/gi;
			let result = "", offset = 0;
			for (const match of text.matchAll(scriptBlock)) {
				const [block, open, body, close] = match;
				result += replaceSegment(text.slice(offset, match.index) + open) + body + close;
				offset = match.index + block.length;
			}
			return result + replaceSegment(text.slice(offset));
		}

		function buildOpeningPreviewDocument(value) {
			const source = String(value || "");
			const content = replaceTavernFrameAvatarMacros(rewriteTavernStaticMarkup(isHtmlOpening(source)
				? source
				: '<div class="dsh-tavern-greeting-text">' + escapeOpeningPreviewText(source) + '</div>'));
			const preserveMixedTextLines = isHtmlOpening(source)
				? '<script data-dsh-preserve-lines>(function(){var walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);var nodes=[];while(walker.nextNode())nodes.push(walker.currentNode);nodes.forEach(function(node){if(node.nodeValue.indexOf("\\n")<0||!node.nodeValue.trim())return;var parent=node.parentElement;if(!parent||parent.closest("script,style,pre,textarea,code"))return;var span=document.createElement("span");span.className="dsh-tavern-preserve-lines";node.replaceWith(span);span.appendChild(node);});})();</script>'
				: '';
			return '<!doctype html><html><head><meta charset="utf-8">'
				+ '<meta name="viewport" content="width=device-width,initial-scale=1">'
				+ '<meta name="referrer" content="no-referrer">'
				+ '<meta http-equiv="Content-Security-Policy" content="default-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; img-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; media-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; style-src dsh-app://app/api/dsh-tavern/ \'unsafe-inline\' https: http:; font-src dsh-app://app/api/dsh-tavern/ https: http: data:; script-src dsh-app://app/api/dsh-tavern/ \'unsafe-inline\' \'unsafe-eval\' https: http: data: blob:; connect-src dsh-app://app/api/dsh-tavern/ https: http: ws: wss: data: blob:; frame-src https: http: data: blob:; form-action https: http:">'
				+ '<base target="_blank">'
				+ '<style>@layer dsh-tavern-base,theme,base,components,utilities;html,body,*{scrollbar-width:none!important;scrollbar-gutter:auto!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}@layer dsh-tavern-base{html,body{margin:0;min-height:100%;background:#fff;color:#1f2328;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}body{box-sizing:border-box;padding:16px}.dsh-tavern-greeting-text,.dsh-tavern-preserve-lines{white-space:pre-wrap;overflow-wrap:anywhere}.dsh-tavern-greeting-text{font-size:14px;line-height:1.7}img,video{max-width:100%;height:auto}}</style>'
				+ tavernIconDependencies() + tavernStaticAssetShim() + '</head><body>' + content + preserveMixedTextLines + '</body></html>';
		}

		function installTavernFrameVariableAliases() {
			window.getAllVariables = function () {
				// Read through the live Helper API so context updates and MVU view
				// observation use the same path. Each read already returns a copy.
				// Historical frames must not merge variables from later messages.
				const merged = Object.assign({}, window.getVariables({ type: "global" }), window.getVariables({ type: "character" }), window.getVariables({ type: "chat" }));
                Object.assign(merged, window.getVariables({ type: "message", message_id: window.getCurrentMessageId() }));
                return merged;
			};
		}

		function installTavernStatusRefresh(token) {
			// A legacy status may render only once. Observe reads, not card names or
			// source patterns; give event handlers and existing 4s polls time to catch up.
			// A card that re-reads the same data later polls by itself (some every 10s):
			// reloading it would only blank the panel and refetch its assets.
			const read = window.getVariables;
			const reads = new Map();
			const subscriptions = new Map();
			let timer = 0, requested = false, writes = false, polling = false;
			document.addEventListener("input", function () { writes = true; }, true);
			document.addEventListener("change", function () { writes = true; }, true);
			["eventOn", "eventOff"].forEach(function (name) {
				const original = window[name];
				window[name] = function (event, handler) {
					if (event === "mag_variable_update_ended" || event === "MESSAGE_UPDATED") {
						if (!subscriptions.has(event)) subscriptions.set(event, new Set());
						if (name === "eventOn") subscriptions.get(event).add(handler);
						else subscriptions.get(event).delete(handler);
					}
					return original.apply(this, arguments);
				};
			});
			function optionFor(entry) {
				return entry.current ? Object.assign({}, entry.option, { message_id: window.getCurrentMessageId() }) : entry.option;
			}
			window.getVariables = function (option) {
				const normalized = Object.assign({ type: "message" }, option || {});
				const current = normalized.type === "message" && (normalized.message_id == null || normalized.message_id === window.getCurrentMessageId());
				if (current) delete normalized.message_id;
				const result = read.apply(this, arguments);
				const key = JSON.stringify([normalized, current]), now = Date.now(), previous = reads.get(key);
				// Re-reads during the first render burst are not polling.
				if (previous && now - previous.first >= 2000) polling = true;
				reads.set(key, { option: normalized, current: current, value: JSON.stringify(result), first: previous ? previous.first : now });
				return result;
			};
			// Reloading a read-only view is safe; never automatically replay Helper
			// mutations from a card that uses its UI as an execution surface.
			["replaceVariables", "updateVariablesWith", "setChatMessages"].forEach(function (name) {
				const original = window[name];
				if (typeof original !== "function") return;
				window[name] = function () { writes = true; return original.apply(this, arguments); };
			});
			addEventListener("message", function (event) {
				const data = event && event.data;
				if (event.source !== parent || !data || data.token !== token || data.type !== "dsh-tavern-helper-context-update" || timer || requested || writes || polling) return;
				timer = setTimeout(function () {
					timer = 0;
					if (writes || requested || polling || Array.from(subscriptions.values()).some(function (handlers) { return handlers.size > 0; })) return;
					const stale = Array.from(reads.values()).some(function (entry) { return JSON.stringify(read(optionFor(entry))) !== entry.value; });
					if (!stale) return;
					requested = true;
					const host = window.parent;
					if (host && typeof host.postMessage === "function") host.postMessage({ type: "dsh-tavern-status-stale", token: token }, "*");
				}, 5000);
			});
		}

		// @include opening-preview.js
		// @include modules/frame-lifecycle.js
		// @include legacy-composer.js
		// @include landing-styles.js
		// @include brand.js
		// @include subagent-catalog-sync.js
		// @include card-agent-resource-sync.js

		// @include text-colors.js
		// @include frame-storage.js
		// @include fonts.js
		// @include settings-ui.js
		// @include mod-clients.js
		// @include-mods client/core.js
		// @include modal.js
// @include stage-includes/frame-document.js
		// @include speech-recognition-ui.js
		// @include asset-launcher.js
		// @include card-zip-entry.js
		// @include card-dsh-export.js
		// @include card-scripts.js

		function substituteTavernIdentityMacros(value, context) {
			return String(value || "")
				.replace(/{{\s*user\s*}}/gi, String(context.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你")))
				.replace(/{{\s*char\s*}}/gi, String(context.characterName || context.character?.name || (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色")));
		}

		// @include modules/frame-touch-scroll.js
		// @include font-wheel.js
		// @include frame-zoom.js
		// @include frame-theme.js

		// @include modules/frame-viewport-height.js
        // @include-domain frame-sizing.js
        // @include modules/frame-sizing.js

		// @include modules/sidebar-start.js

		// 卡片常写“鼠标在哪卡就朝哪倾斜”的 3D 特效，按钮随鼠标跑，很难点中（如《道渊》开场白）。
		// 鼠标移动期间脚本写入的小角度 rotateX/rotateY 在绘制前还原；翻牌等大角度和样式表动画不受影响。
		// Chromium 的 style.transform 不是可改写的访问器，只能在写入后用 MutationObserver 还原。
		function installTavernPointerTiltGuard(win) {
			var root = win.document && win.document.documentElement;
			if (!root || typeof win.MutationObserver !== "function") return;
			var lastMove = -Infinity;
			["mousemove", "pointermove"].forEach(function (type) { win.addEventListener(type, function () { lastMove = Date.now(); }, true); });
			function tilt(value) {
				var pattern = /rotate[XY]\(\s*(-?[\d.]+)(?:deg)?\s*\)/g, match, moved = false;
				while ((match = pattern.exec(String(value || "")))) {
					var angle = Math.abs(Number(match[1]));
					if (!(angle <= 30)) return false;
					if (angle > 0) moved = true;
				}
				return moved;
			}
			new win.MutationObserver(function (records) {
				if (Date.now() - lastMove > 250) return;
				// 同一批里最后一个被接受的值：批前的值，或批内写入的非倾斜值。
				var accepted = new Map(), parser = win.document.createElement("span").style;
				records.forEach(function (record) {
					if (!record.target.style) return;
					parser.cssText = record.oldValue || "";
					var value = { transform: parser.getPropertyValue("transform"), priority: parser.getPropertyPriority("transform") };
					if (!accepted.has(record.target) || !tilt(value.transform)) accepted.set(record.target, value);
				});
				accepted.forEach(function (previous, target) {
					if (!tilt(target.style.getPropertyValue("transform"))) return;
					if (previous.transform) target.style.setProperty("transform", previous.transform, previous.priority);
					else target.style.removeProperty("transform");
				});
			}).observe(root, { subtree: true, attributes: true, attributeFilter: ["style"], attributeOldValue: true });
		}

		// A srcdoc message has no form endpoint. Native option buttons often omit
		// type="button"; their default submit would otherwise navigate to
		// about:srcdoc? and replace the live card document after the click handlers ran.
		// Keep submit bubbling so card-owned handlers still observe the interaction.
		function installTavernFrameFormGuard(win) {
			win.document.addEventListener("submit", function (event) { event.preventDefault(); }, true);
		}

		// A card can ship a looping soundtrack and a looping trailer together.
		// Start with the soundtrack, then let the card's native media controls switch sources.
		function installTavernFrameSoundtrack(win) {
			const document = win.document;
			const soundtrack = "audio[autoplay][loop]";
			const trailer = "video[autoplay][loop]";
			const paired = new WeakSet();
			const audible = node => !node.muted && node.volume > 0;
			const tracks = () => Array.from(document.querySelectorAll(soundtrack)).filter(audible);
			function silenceTrailers(except) {
				for (const video of document.querySelectorAll(trailer)) {
					if (video === except) continue;
					paired.add(video);
					video.muted = true;
				}
			}
			document.addEventListener("DOMContentLoaded", function () {
				if (tracks().length) silenceTrailers();
			}, { once: true });
			function onPlayback(event) {
				const media = event.target;
				if (media.paused || !audible(media)) return;
				if (media.matches?.(soundtrack)) silenceTrailers();
				else if (media.matches?.(trailer)) {
					if (!paired.has(media)) {
						if (tracks().length) silenceTrailers();
					} else {
						silenceTrailers(media);
						for (const track of tracks()) if (!track.paused) track.pause();
					}
				}
			}
			document.addEventListener("play", onPlayback, true);
			document.addEventListener("volumechange", onPlayback, true);
		}

		// The frame document is rebuilt for every mounted floor, and these snippets never
		// depend on `input`: stringify them once instead of re-walking ten function bodies
		// on the streaming path. Lazily filled so the values exist after all includes ran.
		let tavernFrameStaticSourcesCache = null;
		function tavernFrameStaticSources() {
			if (tavernFrameStaticSourcesCache) return tavernFrameStaticSourcesCache;
			tavernFrameStaticSourcesCache = Object.freeze({
				historyReader: createTavernHistoryReader.toString(),
				contextUpdate: applyTavernHelperContextUpdate.toString(),
				variableReceipt: applyTavernVariableReceipt.toString(),
				frameVariableReceipt: applyTavernFrameVariableReceipt.toString(),
				messageReader: createTavernHelperMessageReader.toString(),
				messageWriter: createTavernHelperMessageWriter.toString(),
				messageCreator: createTavernHelperMessageCreator.toString(),
				contextReceipt: isCurrentTavernHelperContext.toString(),
				variablesFloor: tavernHelperVariablesFloor.toString(),
				installHelperContext: installTavernHelperContext.toString(),
				frameStorage: installFrameStorage.toString(),
				viewportFloor: tavernFrameViewportFloor.toString(),
				fontWheel: installFrameFontWheel.toString(),
				fontWheelStep: fontWheelStep.toString(),
				textColors: installTavernTextColors.toString(),
				quoteRanges: findTavernQuoteRanges.toString(),
				frameSizing: installTavernFrameSizing.toString(),
				frameCardData: installTavernFrameCardData.toString(),
				resourceReader: createTavernResourceReader.toString(),
				trustedHostFacade: installTavernTrustedHostFacade.toString(),
				helperUtilities: installTavernHelperUtilities.toString(),
				helperEventApi: installTavernHelperEventApi.toString(),
				helperMacroApi: installTavernHelperMacroApi.toString(),
				helperRegexApi: installTavernHelperRegexApi.toString(),
				regexEngine: createTavernRegexEngine.toString(),
				helperDisplayApi: installTavernHelperDisplayApi.toString(),
				helperGenerationApi: installTavernHelperGenerationApi.toString(),
				helperCompatibilityApi: installTavernHelperCompatibilityApi.toString(),
				helperPromptApi: installTavernHelperPromptApi.toString(),
				messageGenerationBridge: installTavernMessageGenerationBridge.toString(),
				cryptoSubtlePolyfill: installTavernCryptoSubtlePolyfill.toString(),
				embeddedImages: installTavernEmbeddedImages.toString(),
				pointerTiltGuard: installTavernPointerTiltGuard.toString(),
				frameFormGuard: installTavernFrameFormGuard.toString(),
				frameSoundtrack: installTavernFrameSoundtrack.toString(),
				remoteDocumentLoader: installTavernRemoteDocumentLoader.toString(),
				sessionOpeningBridge: installSessionOpeningBridge.toString(),
				frameVariableAliases: installTavernFrameVariableAliases.toString(),
				statusRefresh: installTavernStatusRefresh.toString(),
				openingPreviewBridge: installOpeningPreviewBridge.toString(),
				hScroll: installHScroll.toString(),
				frameLifecycle: createTavernFrameLifecycle.toString(),
				legacyComposer: installLegacyTavernComposer.toString(),
				frameTouch: installTavernFrameTouch.toString(),
				scrollTouchChain: scrollTavernTouchChain.toString(),
				stEsmShimBootstrap: typeof ST_ESM_MODULE_EXPORTS === "object" && typeof normalizeStEsmPath === "function" && typeof installStEsmShim === "function"
					? "(function(){const ST_ESM_MODULE_EXPORTS=" + JSON.stringify(ST_ESM_MODULE_EXPORTS) + ";" + normalizeStEsmPath.toString() + ";" + installStEsmShim.toString() + ";installStEsmShim(window);})()"
					: "",
				lwbIframeClientSnippet: typeof stLwbIframeBridgesClient === "object" && stLwbIframeBridgesClient && typeof stLwbIframeBridgesClient.buildLwbIframeInlineSnippet === "function"
					? stLwbIframeBridgesClient.buildLwbIframeInlineSnippet({ wrapScriptTag: false, requestAvatars: true }).replace(/<\/script/gi, "<\\/script")
					: "",
				lwbIframeClientSnippetNoAvatars: typeof stLwbIframeBridgesClient === "object" && stLwbIframeBridgesClient && typeof stLwbIframeBridgesClient.buildLwbIframeInlineSnippet === "function"
					? stLwbIframeBridgesClient.buildLwbIframeInlineSnippet({ wrapScriptTag: false, requestAvatars: false }).replace(/<\/script/gi, "<\\/script")
					: ""
			});
			return tavernFrameStaticSourcesCache;
		}

		// A floor with no script, no inline handler and no template syntax never evaluates
		// the vendor runtime — but the Tailwind runtime builds its stylesheet from class
		// names at load time, so utility markup (or @apply) keeps the full payload.
		const TAVERN_FRAME_UTILITY_TOKEN = /^(?:[a-z0-9-]+:)*(?:(?:-?(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|w|h|size|min-w|min-h|max-w|max-h|gap|gap-x|gap-y|inset|top|right|bottom|left|z|text|bg|border|rounded|shadow|opacity|font|leading|tracking|order|col|row|space-x|space-y|scale|rotate|translate-x|translate-y|duration|delay|grid-cols|grid-rows|aspect|basis|grow|shrink|flex)-[\w./[\]#%-]+)|(?:flex|grid|hidden|block|inline-flex|inline-block|inline|contents|absolute|relative|fixed|sticky|static|truncate|uppercase|lowercase|capitalize|italic|underline|visible|invisible|isolate|sr-only|antialiased|transition|transform|resize|outline-none|pointer-events-none|select-none|whitespace-nowrap|list-none|object-cover|items-center|items-start|items-end|justify-center|justify-between|justify-start|justify-end|self-center|overflow-hidden|overflow-auto|overflow-y-auto|overflow-x-auto))$/i;
		function tavernFrameUsesTailwindUtilities(html) {
			const attributes = String(html || "").match(/class\s*=\s*(?:"[^"]*"|'[^']*')/gi);
			if (!attributes) return false;
			for (let index = 0; index < attributes.length; index += 1) {
				const raw = attributes[index];
				const body = raw.slice(raw.indexOf("=") + 1).replace(/^\s*["']|["']\s*$/g, "");
				const tokens = body.split(/\s+/);
				for (let token = 0; token < tokens.length; token += 1) {
					if (tokens[token] && TAVERN_FRAME_UTILITY_TOKEN.test(tokens[token])) return true;
				}
			}
			return false;
		}

		function tavernFrameUsesHelperRuntime(html) {
			const source = String(html || "");
			if (/<script\b/i.test(source)) return true;
			if (/\son[a-z]+\s*=/i.test(source)) return true;
			if (/\bv-[a-z][a-z-]*\s*[:=]|\{\{|\s@[a-z][a-z-]*\s*=|\s:[a-z][a-z-]*\s*=/i.test(source)) return true;
			if (/text\/tailwindcss/i.test(source)) return true;
			return tavernFrameUsesTailwindUtilities(source);
		}

		const TAVERN_FRAME_LWB_AVATAR_RE = /\bxb-(?:user-|char-)?avatar\b|--xb-(?:user-|char-)?avatar\b/i;
		const TAVERN_FRAME_LWB_EXPLICIT_RE = /\bxb-(?:user-|char-)?avatar\b|--xb-(?:user-|char-)?avatar\b|data-xiaobaix-var|\b(?:xiaobaix|LittleWhiteBox|STscript|stscript|callGenerate|CallGenerate|updateTemplateVariables|loadExternalPage|worldbookRequest|generateRequest|runCommand|iframe-ready|request-context|st-context|st-event|VARIABLE_UPDATE)\b/i;
		const TAVERN_FRAME_HOST_VDOM_RE = /\b(?:parent|top)\s*\.\s*(?:document|\$|jQuery)\b|#chat\b|\b(?:rm_ch_create_block|form_create|character_json_data|avatar_url_pole|extensionsMenu|extensions_settings|mes_stop|send_but|send_form|form_sheld|sheld|top-bar|top-settings-holder|WorldInfo|option_start_new_chat|user_avatar_image)\b/;

		function tavernFrameNeedsLwbBridge(html, helperContext, hasRewrittenStEsm) {
			const source = String(html || "");
			if (TAVERN_FRAME_LWB_EXPLICIT_RE.test(source)) return true;
			if (hasRewrittenStEsm) return true;
			// DSH 原生卡（stCompat === false）不含 ST 脚本/正则/小白X 扩展，普通 <script> 不注入 8.4 KB 的 LWB 桥接代码。
			if (helperContext && helperContext.stCompat === false) return false;
			return /<script\b|\son[a-z]+\s*=/i.test(source);
		}

		function tavernFrameNeedsHostVirtualDom(html) {
			return TAVERN_FRAME_HOST_VDOM_RE.test(String(html || ""));
		}

		function installTavernFrameCardData(createResourceReader, installHostFacade) {
			const context = window.__dshTavernReadHelperContext;
			const resources = createResourceReader();
			const facade = window.SillyTavern;
			function currentCharacter() {
				const state = context();
				const character = state.characterResourceAccess ? resources.read(state.characterResourceAccess) : state.character;
				if (!character) return null;
				const data = structuredClone(character.data || character);
				const path = character.path || state.character?.path || data.path;
				const name = data.name || character.name || state.characterName;
				const avatar = character.avatar || state.character?.avatar || path || (name ? name + '.png' : '');
				return resources.exposeCharacterScripts({ ...data, data, path, avatar }, state.characterScriptAccess);
			}
			window.getCharData = name => !name || name === 'current' || name === context().characterName ? currentCharacter() : null;
			Object.defineProperties(facade, {
				characters: { configurable: true, get() { const character = currentCharacter(); return character ? [character] : []; } },
				characterId: { configurable: true, get() { return context().character ? 0 : undefined; } },
				getOneCharacter: { configurable: true, value: async function (avatar) {
					const current = currentCharacter();
					if (!current) return undefined;
					const requested = avatar === undefined || avatar === null ? '' : String(avatar);
					if (!requested) return current;
					const name = String(current.data?.name || current.name || '');
					const ids = [current.avatar, current.path, name ? name + '.png' : ''].filter(Boolean);
					return ids.includes(requested) ? current : undefined;
				} }
			});
			// The visible floor can run before its shared script host has mounted.
			// The shared host takes over this fallback once its APIs are ready.
			if (window.parent.SillyTavern?.getCurrentChatId?.() !== String(context().chatId || '')) {
				const release = installHostFacade(window.parent, window, -0.5, ['SillyTavern'], { virtualDom: false });
				window.addEventListener('pagehide', release, { once: true });
				window.addEventListener('unload', release, { once: true });
			}
		}

		function buildTavernFrameDocument(input) {
			const html = replaceTavernFrameAvatarMacros(
				rewriteTavernStaticMarkup(String(input && (input.content !== undefined ? input.content : input.html) || "")),
				input && input.helperContext
			);
			const sources = tavernFrameStaticSources();
			const sizing = tavernFrameSizing(html, input && input.frameSizing, input && input.persistent ? input.panelId : undefined);
            const token = JSON.stringify(String(input && input.token || "")).replace(/</g, "\\u003c");
			const helperContext = JSON.stringify(input && input.helperContext || null).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
			const helperTurn = Math.max(0, Number(input && input.turn) || 0);
			// preview companions share only their owner-issued storage grant
			const preparationRuntime = input && input.openingPreview && input.openingPreview.runtime
				? buildTavernHelperScriptParts({ token: input.token, context: input.openingPreview.runtime.context, scripts: input.openingPreview.runtime.scripts, frameStorage: input.frameStorage, previewScope: true }) : null;
			// P1-5: a plain message floor whose markup is static (no <script>, inline handler,
			// Vue template or Tailwind utility class) never evaluates the ~860KB vendor runtime.
			// Opening previews and preparation runtimes keep the full dependency set.
			const messageRuntime = !input || !input.helperContext || input.openingPreview || tavernFrameUsesHelperRuntime(html);
			const frameHasScript = !input || !input.helperContext || Boolean(input.openingPreview) || /<script\b|\son[a-z]+\s*=/i.test(html);
			const trustedCardMode = input?.trustedCardMode !== false;
			const characterShim = trustedCardMode && input?.helperContext?.characterResourceAccess && /\b(?:getCharData|SillyTavern)\b/.test(html)
				? '<script data-dsh-tavern-frame-card>(' + sources.frameCardData + ')(' + sources.resourceReader + ',' + sources.trustedHostFacade + ');<\/script>' : '';
			// A frame its host sizes (a stage card page fills its sheet) keeps the page's own root height and needs no height:
			// no content-height reset of the roots and no reporter walking the whole document after every layout-changing
			// mutation. Reset to content height, a page centred on its root (top: 50% of html) centres on a zero-height root,
			// at the frame's top edge with half of it above the frame (bug:triangle-case-report-timing).
			const hostSized = input && input.hostSized === true;
			const helperDependencies = input && input.leanRuntime === true ? "" : input && (input.helperContext || input.openingPreview) ? (messageRuntime ? tavernHelperMessageDependencies() : tavernIconDependencies()) : sillyTavernCssCompatibilityDependencies(sizing, hostSized) + (/<script\b/i.test(html) ? tavernHelperMessageDependencies() : "");
			const storageShim = '<script data-dsh-tavern-storage>(function(){try{void window.localStorage;return;}catch(e){}var values=Object.create(null),keys=[];var storage={getItem:function(key){key=String(key);return Object.prototype.hasOwnProperty.call(values,key)?values[key]:null;},setItem:function(key,value){key=String(key);if(!Object.prototype.hasOwnProperty.call(values,key))keys.push(key);values[key]=String(value);},removeItem:function(key){key=String(key);if(!Object.prototype.hasOwnProperty.call(values,key))return;delete values[key];keys.splice(keys.indexOf(key),1);},clear:function(){values=Object.create(null);keys=[];},key:function(index){index=Number(index);return index>=0&&index<keys.length?keys[index]:null;}};Object.defineProperty(storage,"length",{enumerable:true,get:function(){return keys.length;}});try{Object.defineProperty(window,"localStorage",{configurable:true,enumerable:true,value:storage});}catch(e){}})();<\/script>';
			const helperShim = input && input.helperContext ? '<script data-dsh-tavern-helper>(function(){var token=' + token + ',state=' + helperContext + ',turn=' + helperTurn + ',nextId=1,pending=Object.create(null),listeners=Object.create(null),endedSubscribed=false;var readMessage=(' + sources.historyReader + ')({context:function(){return state;},install:function(row){state.messages[row.message_id]=row;}});window.__dshTavernReadHelperContext=function(){return state;};var applyContextUpdate=' + sources.contextUpdate + ',applyVariableReceipt=' + sources.variableReceipt + ',applyFrameVariableReceipt=' + sources.frameVariableReceipt + ',versionedWrites=' + JSON.stringify(!input.openingPreview) + ';function installReceiptContext(result,isCurrent){if(!isCurrent(state,result.context))return;var notify=result.displayFrameVersion===1&&result.context.stateRevision>state.stateRevision,previous=notify&&endedSubscribed?copy(state):null;state=Object.assign({},state,result.context);if(notify)emitContextEvents(["MESSAGE_UPDATED","mag_variable_update_ended"],previous);}function emitContextEvents(names,previous){Promise.resolve().then(async function(){for(var index=0;index<names.length;index+=1){var name=names[index];if(window.Mvu&&name===window.Mvu.events.VARIABLE_UPDATE_ENDED)await window.eventEmit(name,floorVariables(currentId()),previous);else await window.eventEmit(name,currentId());}}).catch(function(error){console.error(error);});}if(window.Vue)Object.assign(window,window.Vue);window.errorCatched=function(factory){return function(){try{return factory.apply(this,arguments);}catch(error){console.error(error);return {};}};};function copy(value){try{return structuredClone(value);}catch(e){return JSON.parse(JSON.stringify(value));}}function lastId(){return Math.max(-1,(state.messages||[]).length-1);}function normalizeId(value){var id=Number(value);if(!Number.isFinite(id))id=lastId();if(id<0)id=(state.messages||[]).length+id;return Math.max(0,Math.min(lastId(),id));}function currentId(){var mapped=state.turnMessageIds&&state.turnMessageIds[String(turn)];return mapped===undefined?lastId():normalizeId(mapped);}function syncFrameName(){var id=currentId();window.name=id>=0?"TH-message--"+id+"--"+token:"";}function selectedVariables(message){return copy(message&&message.variables&&typeof message.variables==="object"?message.variables:{});}var variablesFloor=' + sources.variablesFloor + ';function floorVariables(id){return selectedVariables(readMessage(variablesFloor(state.messages,id)));}var messagesFor=(' + sources.messageReader + (globalThis.__dshTavernT?.("frameDocument.c84cdf65") ?? ")({context:function(){return state;},currentId:currentId,copy:copy,readMessage:readMessage});function call(method,args){if(versionedWrites&&method===\"updateTavernHelperVariables\"&&args.option.type===\"message\"&&state.chatId&&Number.isSafeInteger(state.stateRevision))args.contextBaseline={displayFrameVersion:1,chatId:state.chatId,stateRevision:state.stateRevision,lifecycleRevision:Number(state.lifecycleRevision)||0,historyWindowVersion:state.historyAccess?1:undefined};return new Promise(function(resolve,reject){var requestId=String(nextId++);pending[requestId]={resolve:resolve,reject:reject};parent.postMessage({type:\"dsh-tavern-helper-call\",token:token,requestId:requestId,method:method,args:copy(args||{})},\"*\");});}function optionOf(option){var value=option&&typeof option===\"object\"?copy(option):{type:\"message\"};if(!value.type)value.type=\"message\";if([\"message\",\"chat\",\"character\",\"global\",\"script\"].indexOf(value.type)<0)throw Object.assign(new Error(\"尚未支持的变量作用域: \"+value.type),{code:\"TAVERN_CAPABILITY_UNSUPPORTED\"});if(value.type===\"message\"){if(value.message_id===undefined||value.message_id===null)value.message_id=currentId();else if(value.message_id===\"latest\")value.message_id=lastId();}return value;}function localReplace(variables,option){option=optionOf(option);if(option.type===\"chat\"){state.chatVariables=copy(variables);if(variables&&typeof variables.playerName===\"string\"&&variables.playerName.trim())state.playerName=variables.playerName.trim();}else if(option.type===\"character\")state.characterVariables=copy(variables);else if(option.type===\"global\")state.globalVariables=copy(variables);else if(option.type===\"script\"){if(!state.scriptVariables)state.scriptVariables={};state.scriptVariables[option.script_id]=copy(variables);}else{var message=readMessage(normalizeId(option.message_id));if(message){message.variables=copy(variables);if(Array.isArray(message.swipes_data))message.swipes_data[message.swipe_id||0]=copy(variables);}}}addEventListener(\"message\",function(event){var data=event&&event.data;if(event.source!==parent||!data||data.token!==token)return;if(data.type===\"dsh-tavern-helper-context-update\"){var ended=window.Mvu?window.Mvu.events.VARIABLE_UPDATE_ENDED:null,previous=ended&&endedSubscribed?copy(state):null,applied;try{applied=applyContextUpdate(state,data.update);}catch(error){parent.postMessage({type:\"dsh-tavern-helper-context-request\",token:token},\"*\");return;}state=applied.context;if(Number.isFinite(Number(applied.turn)))turn=Math.max(0,Number(applied.turn));syncFrameName();emitContextEvents(Array.isArray(applied.events)?applied.events:[],previous);return;}if(data.type!==\"dsh-tavern-helper-response\")return;if(data.ok&&data.result){if(data.result.contextDelta){var next=applyFrameVariableReceipt(state,data.result.contextDelta,applyVariableReceipt);if(next&&next!==state){var previous=endedSubscribed?copy(state):null;state=next;emitContextEvents([\"MESSAGE_UPDATED\",\"mag_variable_update_ended\"],previous);}else if(!next)parent.postMessage({type:\"dsh-tavern-helper-context-request\",token:token},\"*\");}if(data.result.context)installReceiptContext(data.result,") + sources.contextReceipt + (globalThis.__dshTavernT?.("frameDocument.f79c15eb") ?? ");if(Object.prototype.hasOwnProperty.call(data.result,\"worldbook\"))state.worldbook=copy(data.result.worldbook);}var task=pending[data.requestId];if(!task)return;delete pending[data.requestId];if(data.ok){syncFrameName();task.resolve(data.result);}else task.reject(new Error(String(data.error||\"Helper 调用失败\")));});syncFrameName();window.getCurrentMessageId=currentId;window.getLastMessageId=lastId;window.getChatMessages=messagesFor;window.DshCardFaces={faces:function(names){return call(\"getCardFaces\",{names:Array.isArray(names)?names.map(String):[]}).then(function(rows){return rows.map(function(row){return{name:row.name,avatar:URL.createObjectURL(row.blob)};});});}};var cardAssets=new Map();window.DshCardAssets={asset:function(ref){ref=ref&&typeof ref===\"object\"?ref:{};var args={kind:ref.kind,id:ref.id,variant:ref.variant,file:ref.file,size:ref.size},key=JSON.stringify(args);if(!cardAssets.has(key)){var task=call(\"getCardAsset\",args).then(function(blob){return URL.createObjectURL(blob);});task.catch(function(){cardAssets.delete(key);});cardAssets.set(key,task);}return cardAssets.get(key);}};window.getCurrentCharacterName=function(){return String(state.characterName||state.character&&state.character.name||\"\");};window.getWorldbookNames=function(){return state.worldbook&&state.worldbook.name?[state.worldbook.name]:[];};window.getCharWorldbookNames=function(){return {primary:state.worldbook&&state.worldbook.name||null,additional:[]};};window.getGlobalWorldbookNames=function(){return [];};window.getChatWorldbookName=function(){return null;};window.SillyTavern=Object.assign(window.SillyTavern||{},{substituteParams:function(value){return window.substitudeMacros(value);}});window.getVariables=function(option){option=optionOf(option);if(option.type===\"chat\")return copy(state.chatVariables||{});if(option.type===\"character\")return copy(state.characterVariables||{});if(option.type===\"global\")return copy(state.globalVariables||{});if(option.type===\"script\")return copy(state.scriptVariables&&state.scriptVariables[option.script_id]||{});return floorVariables(normalizeId(option.message_id));};window.replaceVariables=function(variables,option){option=optionOf(option);var plain=copy(variables||{}),before=window.getVariables(option),beforePlayerName=state.playerName,revision=[state.chatId,state.lifecycleRevision,state.stateRevision];localReplace(plain,option);var task=call(\"updateTavernHelperVariables\",{option:option,variables:plain}).then(function(result){if(result&&result.stale)throw new Error(\"聊天已变化，变量未保存\");return copy(plain);}).catch(function(error){if(JSON.stringify(revision)===JSON.stringify([state.chatId,state.lifecycleRevision,state.stateRevision])&&JSON.stringify(window.getVariables(option))===JSON.stringify(plain)){localReplace(before,option);if(option.type===\"chat\")state.playerName=beforePlayerName;}throw error;});task.catch(function(error){console.error(error);});return task;};window.insertOrAssignVariables=function(variables,option){return window.replaceVariables(window._.mergeWith(window.getVariables(option),copy(variables||{}),function(left,right){return Array.isArray(right)?right:undefined;}),option);};window.insertVariables=function(variables,option){return window.replaceVariables(window._.mergeWith({},copy(variables||{}),window.getVariables(option),function(left,right){return Array.isArray(right)?right:undefined;}),option);};window.updateVariablesWith=async function(updater,option){option=optionOf(option);var current=window.getVariables(option),next=typeof updater===\"function\"?updater(copy(current)):current;if(next&&typeof next.then===\"function\")next=await next;if(next===undefined)next=current;next=copy(next);return await window.replaceVariables(next,option);};window.deleteVariable=async function(path,option){option=optionOf(option);var next=window.getVariables(option),deleted=window._.unset(next,String(path||\"\"));await window.replaceVariables(next,option);return{variables:copy(next),delete_occurred:deleted};};window.setChatMessages=(") + sources.messageWriter + ')({context:window.__dshTavernReadHelperContext,copy:copy,request:call});window.retrieveDisplayedMessage=function(messageId){return normalizeId(messageId)===currentId()?window.jQuery(document.body):window.jQuery();};window.toastr={success:function(message){console.info(String(message));},info:function(message){console.info(String(message));},warning:function(message){console.warn(String(message));},error:function(message){console.error(String(message));}};window.eventOn=function(name,handler){(listeners[name]||(listeners[name]=new Set())).add(handler);return handler;};window.eventOff=function(name,handler){if(listeners[name])listeners[name].delete(handler);};window.eventEmit=async function(name){var args=Array.prototype.slice.call(arguments,1),items=listeners[name]?Array.from(listeners[name]):[];for(var i=0;i<items.length;i+=1)await items[i].apply(null,args);};window.tavern_events=Object.assign({},' + JSON.stringify(ST_TAVERN_EVENTS) + ');if(window.SillyTavern&&!Object.prototype.hasOwnProperty.call(window.SillyTavern,"groupId"))window.SillyTavern.groupId=null;if(state.mvuEnabled!==false)window.Mvu={events:{VARIABLE_INITIALIZED:"mag_variable_initialized",VARIABLE_UPDATE_STARTED:"mag_variable_update_started",COMMAND_PARSED:"mag_command_parsed",VARIABLE_UPDATE_ENDED:"mag_variable_update_ended",BEFORE_MESSAGE_UPDATE:"mag_before_message_update"},getMvuData:function(option){return window.getVariables(option);},replaceMvuData:async function(value,option){await window.updateVariablesWith(function(){return value;},option);return copy(value);},parseMessage:function(message,baseline){return call("parseMvuMessage",{message:message,baseline:baseline,lifecycleRevision:Number(state.lifecycleRevision)||0});},isDuringExtraAnalysis:function(){try{if(window.parent&&window.parent!==window&&window.parent.Mvu&&typeof window.parent.Mvu.isDuringExtraAnalysis==="function")return Boolean(window.parent.Mvu.isDuringExtraAnalysis());}catch(e){}return false;},reloadInitVar:async function(data){try{if(window.parent&&window.parent!==window&&window.parent.Mvu&&typeof window.parent.Mvu.reloadInitVar==="function")return await window.parent.Mvu.reloadInitVar(data);}catch(e){}return false;}};window.waitGlobalInitialized=async function(name){if(name==="Mvu")return window.Mvu;return window[name];};(' + sources.helperUtilities + ')(window);(' + sources.helperEventApi + ')(window,{localEvents:true,onSubscriptionsChanged:function(names){endedSubscribed=names.includes("mag_variable_update_ended");parent.postMessage({type:"dsh-tavern-frame-before-generate-hook",token:token,active:names.includes("GENERATION_AFTER_COMMANDS")},"*");}});(' + sources.helperMacroApi + ')({window:window,context:function(){return state;}});(' + sources.helperRegexApi + ')({window:window,context:function(){return state;},createEngine:' + sources.regexEngine + '});(' + sources.helperDisplayApi + ')(window);(' + sources.helperGenerationApi + ')({window:window,request:call,copy:copy});var ready=Promise.all([import(new URL("/api/dsh-tavern/vendor/runtime-assets/zod/index.mjs",document.baseURI).href),import(new URL("/api/dsh-tavern/vendor/runtime-assets/yaml/index.mjs",document.baseURI).href)]).then(function(modules){window.z=modules[0];window.YAML=modules[1];return true;});window.__dshTavernHelperReady=ready;if(window.jQuery&&window.jQuery.fn&&window.jQuery.fn.load&&!window.jQuery.fn.__dshDeferred){var original=window.jQuery.fn.load;var deferred=function(){var self=this,args=arguments;ready.then(function(){original.apply(self,args);});return self;};deferred.__dshDeferred=true;window.jQuery.fn.load=deferred;}})();<\/script>' : '';
			const interactiveHelperShim = input && input.helperContext ? '<script data-dsh-tavern-interactive-helper>(function(){var token=' + token + (globalThis.__dshTavernT?.("frameDocument.a1a1596b") ?? ",nextId=1,pending=Object.create(null);function copy(value){try{return structuredClone(value);}catch(e){return JSON.parse(JSON.stringify(value));}}function call(method,args){return new Promise(function(resolve,reject){var requestId=\"interactive:\"+String(nextId++);pending[requestId]={resolve:resolve,reject:reject};parent.postMessage({type:\"dsh-tavern-helper-call\",token:token,requestId:requestId,method:method,args:copy(args||{})},\"*\");});}addEventListener(\"message\",function(event){var data=event&&event.data;if(event.source!==parent||!data||data.token!==token||data.type!==\"dsh-tavern-helper-response\")return;var task=pending[data.requestId];if(!task)return;delete pending[data.requestId];if(data.ok)task.resolve(data.result);else task.reject(new Error(String(data.error||\"Helper 调用失败\")));});function payload(entries){if(!Array.isArray(entries))throw new TypeError(\"世界书条目必须是数组\");return copy(entries).map(function(entry){delete entry.uid;return entry;});}var versions=Object.create(null);async function fresh(name){var result=await call(\"getTavernHelperWorldbook\",{name:String(name||\"\")});var book=result&&result.worldbook||{};versions[String(name||\"\")]=book.version||\"\";return copy(book.entries||[]);}async function replace(name,entries,current,version){if(!Array.isArray(entries))throw new TypeError(\"世界书条目必须是数组\");var before=new Map(),seen=new Set(),upserts=[];current.forEach(function(entry){before.set(String(entry.uid),JSON.stringify(entry));});copy(entries).forEach(function(entry){var key=entry.uid===undefined?\"\":String(entry.uid);if(key&&seen.has(key))throw new Error(\"世界书条目编号无效或重复\");if(key)seen.add(key);if(!key||before.get(key)!==JSON.stringify(entry))upserts.push(entry);});var deletes=current.filter(function(entry){return!seen.has(String(entry.uid));}).map(function(entry){return entry.uid;});if(!upserts.length&&!deletes.length)return copy(current);var result=await call(\"patchTavernHelperWorldbook\",{name:String(name||\"\"),patch:{version:version,upserts:upserts,deletes:deletes}});var book=result&&result.worldbook||{},byUid=new Map(current.map(function(entry){return[String(entry.uid),entry];}));(book.changed||[]).forEach(function(entry){byUid.set(String(entry.uid),entry);});var written=(book.uids||[]).map(function(uid){return byUid.get(String(uid));});if(written.some(function(entry){return!entry;}))return await fresh(name);versions[String(name||\"\")]=book.version||\"\";return copy(written);}window.getWorldbook=async function(name){return await fresh(name);};window.updateWorldbookWith=async function(name,updater){if(typeof updater!==\"function\")throw new TypeError(\"世界书更新器必须是函数\");var current=await fresh(name),version=versions[String(name||\"\")],draft=copy(current),next=await updater(draft);return await replace(name,next===undefined?draft:next,current,version);};window.createWorldbookEntries=async function(name,entries){var additions=payload(entries),previous;var worldbook=await window.updateWorldbookWith(name,function(current){previous=new Set(current.map(function(entry){return entry.uid;}));return current.concat(additions);});return{worldbook:worldbook,new_entries:worldbook.filter(function(entry){return!previous.has(entry.uid);})};};window.deleteWorldbookEntries=async function(name,predicate){if(typeof predicate!==\"function\")throw new TypeError(\"世界书删除条件必须是函数\");var deleted=[];var worldbook=await window.updateWorldbookWith(name,function(current){return current.filter(function(entry){if(!predicate(copy(entry)))return true;deleted.push(copy(entry));return false;});});return{worldbook:worldbook,deleted_entries:deleted};};window.createChatMessages=(") + sources.messageCreator + ')({context:window.__dshTavernReadHelperContext,copy:copy,request:call});window.triggerSlash=async function(line){if(window.__dshFlushPromptWrites)await window.__dshFlushPromptWrites();return call("triggerTavernSlash",{line:window.substitudeMacros(String(line||""))}).then(function(result){return result&&Object.prototype.hasOwnProperty.call(result,"pipe")?result.pipe:result;});};window.deleteChatMessages=async function(messageIds){var ids=Array.isArray(messageIds)?messageIds.map(Number).filter(Number.isInteger):[];if(!ids.length)return;var result=await call("deleteTavernHelperMessages",{messageIds:ids});if(result&&result.stale)throw new Error("聊天已变化，消息未删除");if(result&&result.context){var current=window.__dshTavernReadHelperContext&&window.__dshTavernReadHelperContext();if(current)Object.assign(current,result.context);}if(result&&Array.isArray(result.deleted)&&result.deleted.length&&typeof window.eventEmit==="function")await window.eventEmit("MESSAGE_DELETED",(window.__dshTavernReadHelperContext().messages||[]).length);};if(window.SillyTavern){window.SillyTavern.deleteMessage=function(messageId){return window.deleteChatMessages([messageId]);};window.SillyTavern.deleteLastMessage=function(){return window.deleteChatMessages([-1]);};window.SillyTavern.getChatCompletionModel=function(){var s=window.__dshTavernReadHelperContext&&window.__dshTavernReadHelperContext();return String(s&&s.chatCompletionModel||"");};}window.rebindCharWorldbooks=async function(_characterName,binding){var result=await call("rebindTavernHelperWorldbooks",{binding:copy(binding||{})});if(result&&result.stale)throw new Error("聊天已变化，世界书未重绑");if(result&&Object.prototype.hasOwnProperty.call(result,"worldbook")){var s=window.__dshTavernReadHelperContext&&window.__dshTavernReadHelperContext();if(s)s.worldbook=copy(result.worldbook);}return result&&result.binding?copy(result.binding):{primary:null,additional:[]};};window.replaceWorldbook=async function(name,entries){if(!Array.isArray(entries))throw new TypeError("世界书条目必须是数组");return await window.updateWorldbookWith(name,function(){return entries;});};window.TavernHelper=window.TavernHelper||{};["getTavernRegexes","formatAsTavernRegexedString","isCharacterTavernRegexesEnabled","triggerSlash","getMessageId","getIframeName","errorCatched","retrieveDisplayedMessage","waitGlobalInitialized","getCurrentMessageId","getLastMessageId","getChatMessages","setChatMessages","getAllVariables","getCurrentCharacterName","getVariables","deleteVariable","replaceVariables","insertOrAssignVariables","insertVariables","updateVariablesWith","generateRaw","createChatMessages","deleteChatMessages","getWorldbook","getCharWorldbookNames","getGlobalWorldbookNames","getChatWorldbookName","getWorldbookNames","updateWorldbookWith","replaceWorldbook","rebindCharWorldbooks","createWorldbookEntries","deleteWorldbookEntries"].forEach(function(name){Object.defineProperty(window.TavernHelper,name,{enumerable:true,configurable:true,get:function(){return window[name];},set:function(value){window[name]=value;}});});(' + sources.helperCompatibilityApi + ')({window:window,context:window.__dshTavernReadHelperContext,request:call,installPromptApi:' + sources.helperPromptApi + ',tavernEvents:window.tavern_events});(' + sources.messageGenerationBridge + ')({window:window,token:token});})();<\/script>' : '';
			const forkStorageShim = '<script data-dsh-tavern-storage>(' + sources.frameStorage + ')(' + frameStorageSeedJson(input && input.frameStorage) + ');<\/script>';
			const mvuViewObservationShim = input && input.helperContext && input.observeMvuView !== false ? '<script data-dsh-tavern-mvu-view-observer>(function(){var token=' + token + ',reported=false;function report(){if(reported)return;reported=true;window.__dshTavernMvuViewUsed=true;parent.postMessage({type:"dsh-tavern-mvu-view-used",token:token,mvuViewUsed:true},"*");}var getMvuData=window.Mvu&&window.Mvu.getMvuData;if(typeof getMvuData==="function")window.Mvu.getMvuData=function(){report();return getMvuData.apply(window.Mvu,arguments);};var getVariables=window.getVariables;if(typeof getVariables==="function")window.getVariables=function(){report();return getVariables.apply(window,arguments);};})();<\/script>' : '';
			// parent.Mvu may throw an Error from another iframe: instanceof alone loses its stack.
			const runtimeReporter = input && input.runtimeReporting === false ? '' : '<script data-dsh-tavern-frame>(function(){var token=' + token + ';var captureDom=' + JSON.stringify(!(input && input.persistent === true)) + (globalThis.__dshTavernT?.("frameDocument.a2016a7c") ?? ";var logs=[],network=[],errors=[],timer=0;function trim(list){if(list.length>100)list.splice(0,list.length-100);}function value(input,depth){if(depth>3)return \"[深度已截断]\";if(input===null||input===undefined||typeof input===\"boolean\"||typeof input===\"number\"||typeof input===\"string\")return typeof input===\"string\"&&input.length>4000?input.slice(0,4000)+\"…[已截断]\":input;try{if(input instanceof Error||Object.prototype.toString.call(input)===\"[object Error]\")return {name:String(input.name),message:String(input.message).slice(0,4000),stack:String(input.stack||\"\").slice(0,4000)};if(Array.isArray(input))return input.slice(0,30).map(function(item){return value(item,depth+1);});if(typeof input===\"object\"){var out={};Object.keys(input).slice(0,30).forEach(function(key){out[key]=value(input[key],depth+1);});return out;}}catch(e){}return String(input);}function cleanUrl(input){try{var parsed=new URL(String(input),location.href);return parsed.protocol+\"//\"+parsed.host+parsed.pathname;}catch(e){return String(input||\"\").split(/[?#]/)[0].slice(0,1000);}}function send(){timer=0;var dom=\"\";try{if(captureDom&&document.body){var copy=document.body.cloneNode(true);Array.prototype.forEach.call(copy.querySelectorAll(\"script[data-dsh-tavern-frame],script[data-dsh-tavern-storage],script[data-dsh-tavern-layout]\"),function(node){node.remove();});dom=copy.innerHTML;}}catch(e){}if(dom.length>100000)dom=dom.slice(0,100000)+\"<!-- 已截断 -->\";parent.postMessage({type:\"dsh-tavern-frame-runtime\",token:token,runtime:{capturedAt:Date.now(),dom:dom,console:logs.slice(),network:network.slice(),errors:errors.slice()}} ,\"*\");}function schedule(){if(timer)return;timer=setTimeout(send,350);}[\"log\",\"info\",\"warn\",\"error\"].forEach(function(level){var original=console[level];console[level]=function(){logs.push({at:Date.now(),level:level,args:Array.prototype.map.call(arguments,function(item){return value(item,0);})});trim(logs);schedule();return original&&original.apply(console,arguments);};});addEventListener(\"error\",function(event){var target=event.target;if(target&&target!==window){errors.push({at:Date.now(),kind:\"resource\",tag:String(target.tagName||\"\"),url:cleanUrl(target.src||target.href||\"\")});}else errors.push({at:Date.now(),kind:\"error\",message:String(event.message||\"\"),source:cleanUrl(event.filename||\"\"),line:Number(event.lineno)||0,column:Number(event.colno)||0});trim(errors);schedule();},true);addEventListener(\"unhandledrejection\",function(event){errors.push({at:Date.now(),kind:\"unhandledrejection\",message:String(event.reason&&event.reason.message||event.reason||\"\")});trim(errors);schedule();});if(typeof window.fetch===\"function\"){var nativeFetch=window.fetch;window.fetch=function(input,init){var started=Date.now(),method=String(init&&init.method||\"GET\").toUpperCase(),url=cleanUrl(input&&input.url||input);return nativeFetch.apply(this,arguments).then(function(response){network.push({at:started,kind:\"fetch\",method:method,url:url,status:Number(response.status)||0,durationMs:Date.now()-started});trim(network);if(!response.ok)schedule();return response;},function(error){network.push({at:started,kind:\"fetch\",method:method,url:url,failed:true,durationMs:Date.now()-started,error:String(error&&error.message||error)});trim(network);schedule();throw error;});};}if(typeof XMLHttpRequest===\"function\"){var nativeOpen=XMLHttpRequest.prototype.open,nativeSend=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.open=function(method,url){this.__dshRequest={started:0,method:String(method||\"GET\").toUpperCase(),url:cleanUrl(url)};return nativeOpen.apply(this,arguments);};XMLHttpRequest.prototype.send=function(){var request=this.__dshRequest||{method:\"GET\",url:\"\"};request.started=Date.now();this.addEventListener(\"loadend\",function(){network.push({at:request.started,kind:\"xhr\",method:request.method,url:request.url,status:Number(this.status)||0,durationMs:Date.now()-request.started});trim(network);if(Number(this.status)>=400)schedule();});return nativeSend.apply(this,arguments);};}addEventListener(\"load\",schedule);schedule();})();</script>");
			// Text replacement and paint-only style writes (clocks, counters, animations) skip the
			// full-document scan: in-flow growth still reaches the ResizeObserver on html/body.
			// Content that grows by exactly as much as the frame just did is sized by the frame
			// (e.g. a 100vh panel below a header). No height fits it, so keep the frame and
			// scroll inside instead of feeding the measurement back forever.
			// Card scripts can briefly remove the root. Skip that measurement; the next
			// activation reattaches observers to the current root without a polling watcher.
			let reporter = '<script data-dsh-tavern-frame>(function(){var token=' + token + ';var viewportFloor=' + sources.viewportFloor + ';var last=0;var queued=false;var active=true;var lastFrame=0,lastGap=null,lockGap=null;function measure(){var body=document.body;if(!body)return 48;var bodyRect=body.getBoundingClientRect();var scrollY=window.scrollY||0;var height=Math.max(body.scrollHeight||0,Math.ceil(bodyRect.bottom+scrollY),48,viewportFloor());function visit(node,clipTop,clipBottom){var style;try{style=getComputedStyle(node);}catch(e){return;}if(style.display==="none")return;if(style.visibility!=="hidden"&&style.position!=="fixed"){var rect=node.getBoundingClientRect();if(rect.width!==0||rect.height!==0){var top=Math.max(rect.top,clipTop),bottom=Math.min(rect.bottom+Math.max(0,parseFloat(style.marginBottom)||0),clipBottom);if(bottom>top)height=Math.max(height,Math.ceil(bottom+scrollY));}}if(String(style.overflowY||style.overflow||"visible")!=="visible"){var own=node.getBoundingClientRect();clipTop=Math.max(clipTop,own.top);clipBottom=Math.min(clipBottom,own.bottom);if(clipBottom<=clipTop)return;}var children=node.children;if(String(node.tagName||"").toLowerCase()==="details"&&!node.open){var summary=node.querySelector("summary");children=summary?[summary]:[];}for(var i=0;i<children.length;i+=1)visit(children[i],clipTop,clipBottom);}visit(body,-Infinity,Infinity);return height;}function report(){queued=false;var root=document.documentElement;if(!active||!root)return;var frame=window.innerHeight,height=measure(),gap=height-frame;if(lockGap!==null&&Math.abs(gap-lockGap)>1)lockGap=null;if(lockGap===null&&gap>1&&lastGap!==null&&frame!==lastFrame&&Math.abs(gap-lastGap)<=1)lockGap=gap;lastFrame=frame;lastGap=gap;if(lockGap!==null)height=frame;root.toggleAttribute("data-dsh-tavern-scroll",height>=32000||lockGap!==null);if(height===last)return;last=height;parent.postMessage({type:"dsh-tavern-frame-height",token:token,height:height},"*");}function schedule(){if(!active||queued)return;queued=true;if(typeof requestAnimationFrame==="function")requestAnimationFrame(report);else setTimeout(report,0);}if(typeof ResizeObserver==="function")var observer=new ResizeObserver(schedule);addEventListener("load",schedule);addEventListener("toggle",schedule,true);if(document.fonts&&document.fonts.ready)document.fonts.ready.then(schedule);var paintOnly={transform:1,"transform-origin":1,translate:1,rotate:1,scale:1,opacity:1,color:1,"background-color":1,filter:1,"box-shadow":1};var scratchStyle=null;function layoutChanged(record){if(record.type==="characterData")return false;if(record.type==="childList"){var nodes=Array.prototype.slice.call(record.addedNodes).concat(Array.prototype.slice.call(record.removedNodes));for(var n=0;n<nodes.length;n+=1)if(nodes[n].nodeType!==3)return true;return false;}if(record.attributeName!=="style")return true;var after=record.target.style;if(!after)return true;var before=scratchStyle||(scratchStyle=document.createElement("span").style);before.cssText=record.oldValue||"";var names=Array.prototype.slice.call(before).concat(Array.prototype.slice.call(after));for(var k=0;k<names.length;k+=1){if(paintOnly[names[k]])continue;if(before.getPropertyValue(names[k])!==after.getPropertyValue(names[k])||before.getPropertyPriority(names[k])!==after.getPropertyPriority(names[k]))return true;}return false;}var mutations=new MutationObserver(function(records){for(var r=0;r<records.length;r+=1)if(layoutChanged(records[r])){schedule();return;}});function observe(){var root=document.documentElement;if(!root)return;mutations.observe(root,{subtree:true,childList:true,attributes:true,attributeOldValue:true,characterData:true});if(typeof observer!=="undefined"){observer.observe(root);if(document.body)observer.observe(document.body);}}addEventListener("message",function(event){var data=event.data;if(event.source!==parent||!data||data.token!==token||data.type!=="dsh-tavern-frame-measure-active")return;active=data.active!==false;if(active){observe();schedule();}else{mutations.disconnect();if(typeof observer!=="undefined")observer.disconnect();}});observe();schedule();})();<\/script>';
			// Animated/polling cards may never become DOM-idle; bound the wait so
			// their authenticated variable channel can start receiving updates.
			const readyReporter = '<script data-dsh-tavern-frame-ready>(function(){var token=' + token + ',armed=false,timer=0,deadline=0,reported=false;function report(){if(reported)return;reported=true;clearTimeout(timer);clearTimeout(deadline);observer.disconnect();var finish=function(){parent.postMessage({type:"dsh-tavern-frame-ready",token:token},"*");};if(typeof requestAnimationFrame==="function")requestAnimationFrame(function(){requestAnimationFrame(finish);});else setTimeout(finish,0);}function schedule(){if(!armed||reported)return;if(timer)clearTimeout(timer);timer=setTimeout(report,240);}var observer=new MutationObserver(schedule);observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,characterData:true});addEventListener("load",schedule);Promise.resolve(window.__dshTavernHelperReady).catch(function(){return false;}).then(function(){armed=true;deadline=setTimeout(report,1000);schedule();});})();<\/script>';
			const layoutNormalizer = '<script data-dsh-tavern-layout>(function(){if(!document.body)return;function clean(){Array.prototype.slice.call(document.body.childNodes).forEach(function(node){var value=String(node.nodeValue||"");if(node.nodeType===3&&!/\\S/.test(value)&&/[\\r\\n]/.test(value))node.nodeValue="";});}clean();if(typeof MutationObserver!=="undefined"){var observer=new MutationObserver(clean);observer.observe(document.body,{childList:true});addEventListener("pagehide",function(){observer.disconnect();},{once:true});}})();<\/script>';
			const fontRuntime = '<script data-dsh-fork-font-wheel>(' + sources.fontWheel + ')(' + token + ',' + sources.fontWheelStep + ',' + JSON.stringify(input && input.frameZoom || null) + ');<\/script>' + frameThemeHead(token, input && input.frameTheme);
            const textColorRuntime = '<script data-dsh-tavern-text-colors>(function(){const colors=(' + sources.textColors + ')(document.body,{enabled:false},' + sources.quoteRanges + ');addEventListener("message",function(event){const data=event.data;if(event.source===parent&&data&&data.token===' + token + '&&data.type==="dsh-tavern-text-colors"){colors.setColors(data.textColorOverrides);colors.setEnabled(data.enabled);if(data.colorScheme==="light"||data.colorScheme==="dark")document.documentElement.style.colorScheme=data.colorScheme;}});addEventListener("pagehide",()=>colors.dispose(),{once:true});})();<\/script>';
            if (sizing) {
                if (sizing.mode !== "content") reporter = "";
                else reporter = reporter.replace("48,viewportFloor()", "48");
            }
            if (hostSized) reporter = "";
            const sizingRuntime = '<script data-dsh-tavern-sizing>(' + sources.frameSizing + ')(' + token + ',' + JSON.stringify(sizing) + ');<\/script>';
            const sizingStyle = !sizing ? "" : '<style data-dsh-tavern-sizing>html[data-dsh-tavern-sizing-scroll]{overflow-y:auto!important}html[data-dsh-tavern-sizing-scroll] body{overflow-y:visible!important}' + (sizing.mode === "content" ? '' : 'html:root,html:root body{height:100%!important;min-height:0!important}html:root body{white-space:normal}') + '</style>';
			// Card module scripts wait for the helper globals (z, YAML) as the script sandbox does;
			// otherwise a module using them at top level races the async import.
			// Also rewrite ST native ESM imports (e.g. import("/script.js"), import("/scripts/..."))
			// inside inline <script type="module"> blocks (such as regex_scripts rendered modules).
			let hasRewrittenStEsm = false;
			const frameHtml = String(html).replace(/<script\b([^>]*\btype\s*=\s*["']?module["']?[^>]*)>([\s\S]*?)<\/script>/gi, function (full, attrs, body) {
				if (/\bsrc\s*=/i.test(attrs)) return full;
				const rewritten = typeof rewriteStEsmImports === "function"
					? rewriteStEsmImports(body, null, { useDataUrl: true })
					: body;
				if (rewritten !== body) hasRewrittenStEsm = true;
				const prefix = helperShim || preparationRuntime ? "await window.__dshTavernHelperReady;" : "";
				return "<script" + attrs + ">" + prefix + rewritten + "<\/script>";
			});
			const needsLwbBridge = !(input && input.leanRuntime === true) && tavernFrameNeedsLwbBridge(html, input && input.helperContext, hasRewrittenStEsm);
			const lwbSnippet = needsLwbBridge
				? (TAVERN_FRAME_LWB_AVATAR_RE.test(html) ? sources.lwbIframeClientSnippet : (sources.lwbIframeClientSnippetNoAvatars || sources.lwbIframeClientSnippet))
				: "";
			if (lwbSnippet && typeof window !== "undefined" && window.__dshStCompat && window.__dshStCompat.lwb && typeof window.__dshStCompat.lwb.ensureHostInstalled === "function") {
				try { window.__dshStCompat.lwb.ensureHostInstalled(window); } catch (_) {}
			}
			const frameNeedsVirtualDom = tavernFrameNeedsHostVirtualDom(html);
			const cleanRuntimeReporter = runtimeReporter.replace('addEventListener("load",schedule);schedule();', 'addEventListener("load",schedule);addEventListener("resize",schedule);schedule();').replace("capturedAt:Date.now(),", "capturedAt:Date.now(),layout:window.__dshTavernFrameLayout?window.__dshTavernFrameLayout():null,").replace('dom=copy.innerHTML;', 'Array.from(copy.querySelectorAll("script[data-dsh-tavern-text-colors],script[data-dsh-tavern-touch]")).forEach(function(node){node.remove();});dom=copy.innerHTML;');
			return '<!doctype html><html><head><meta charset="utf-8">'
                + '<script data-dsh-tavern-crypto>(' + sources.cryptoSubtlePolyfill + ')(window);<\/script>'
                + (trustedCardMode ? '' : '<script data-dsh-tavern-embedded-images>(' + sources.embeddedImages + ')(' + token + ',' + JSON.stringify(TAVERN_EMBEDDED_IMAGE_PATH.source) + ');<\/script>')
                + '<script data-dsh-tavern-tilt-guard>(' + sources.pointerTiltGuard + ')(window);<\/script>'
                + '<script data-dsh-tavern-form-guard>(' + sources.frameFormGuard + ')(window);<\/script>'
                + (/<audio\b/i.test(html) && /<video\b/i.test(html) ? '<script data-dsh-tavern-soundtrack>(' + sources.frameSoundtrack + ')(window);<\/script>' : '')
				+ '<meta name="viewport" content="width=device-width,initial-scale=1">'
				+ '<meta name="referrer" content="' + (trustedCardMode ? 'strict-origin-when-cross-origin' : 'no-referrer') + '">'
				// No base-uri: srcdoc frames a card builds inherit this policy, and a page it
				// embeds (e.g. a map with <base href> to its CDN) must resolve its own files.
				+ '<meta http-equiv="Content-Security-Policy" content="default-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; img-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; media-src dsh-app://app/api/dsh-tavern/ https: http: data: blob:; font-src dsh-app://app/api/dsh-tavern/ https: http: data:; style-src dsh-app://app/api/dsh-tavern/ \'unsafe-inline\' https: http:; script-src dsh-app://app/api/dsh-tavern/ \'unsafe-inline\' \'unsafe-eval\' https: http: data: blob:; connect-src dsh-app://app/api/dsh-tavern/ https: http: wss: data: blob:; frame-src https: http: data: blob:; object-src \'none\'; form-action \'none\'">'
				// A transparent iframe stays transparent only while its color scheme matches the
				// embedding element's; "light dark" followed the OS and painted a white block
				// inside a dark DSH theme.
				+ '<style>@layer dsh-tavern-base,theme,base,components,utilities;html,body,*{scrollbar-width:none!important;scrollbar-gutter:auto!important}*::-webkit-scrollbar{display:none!important;width:0!important;height:0!important}html[data-dsh-tavern-scroll]{overflow-y:auto!important}html[data-dsh-tavern-scroll] body{overflow-y:visible!important}@layer dsh-tavern-base{:root{color-scheme:' + (input && /^(light|dark)$/.test(input.colorScheme) ? input.colorScheme : 'light dark') + '}html,body{box-sizing:border-box;margin:0;min-height:0;background:transparent;color:CanvasText;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:16px;line-height:1.75}body{padding:0 1px;overflow-wrap:anywhere;white-space:pre-wrap}body>*{white-space:normal}maintext{display:block;white-space:pre-wrap;overflow-wrap:anywhere}.dsh-tavern-plain-text{white-space:pre-wrap;overflow-wrap:anywhere}*,*:before,*:after{box-sizing:border-box}img,video,svg,canvas{max-width:100%;height:auto}pre{max-width:100%;overflow:auto;white-space:pre-wrap}table{max-width:100%;border-collapse:collapse}a{color:LinkText}}</style>' + (preparationRuntime ? preparationRuntime.head : helperDependencies) + ((!sizing || sizing.mode === "content") && !hostSized ? '<style data-dsh-tavern-content-roots>html:root,html:root body{height:auto!important;min-height:0!important}html:root[data-dsh-tavern-viewport-roots],html:root[data-dsh-tavern-viewport-roots] body{height:100%!important}</style>' : '') + tavernStaticAssetShim() + '<script data-dsh-tavern-remote-document>(' + sources.remoteDocumentLoader + ')();<\/script>' + storageShim + forkStorageShim + helperShim + interactiveHelperShim + mvuViewObservationShim + cleanRuntimeReporter + sizingStyle
				+ (input && input.helperContext && input.helperContext.openingHost ? '<script data-dsh-tavern-session-opening>(' + sources.sessionOpeningBridge + ')(' + token + ',' + JSON.stringify(Object.assign({}, input.helperContext.openingHost, { extensionSettings: input.helperContext.extensionSettings || {}, lifecycleRevision: input.helperContext.lifecycleRevision })).replace(/</g, '\\u003c') + ');<\/script>' : '')
				+ (helperShim ? '<script data-dsh-tavern-frame-chat-context>(' + sources.installHelperContext + ')({window:window,facade:window.SillyTavern,context:window.__dshTavernReadHelperContext});<\/script>' : '')
				+ ((hasRewrittenStEsm || /\bimport\s*\(/.test(html)) && sources.stEsmShimBootstrap ? '<script data-dsh-tavern-st-esm-shim>' + sources.stEsmShimBootstrap + '<\/script>' : '')
				+ (lwbSnippet ? '<script data-dsh-tavern-lwb-iframe-api>' + lwbSnippet + '<\/script>' : '') + characterShim
				+ (input && input.helperContext ? '<script data-dsh-tavern-frame-variable-aliases>(' + sources.frameVariableAliases + ')();<\/script>' : '')
				+ (input && input.helperContext && input.persistent === true && input.preserveInstance !== true ? '<script data-dsh-tavern-status-refresh>(' + sources.statusRefresh + ')(' + token + ');<\/script>' : '')
				+ (input && input.openingPreview ? '<script data-dsh-tavern-opening-preview>(function(){const install=()=>(' + sources.openingPreviewBridge + ')(' + token + ',' + JSON.stringify(input.openingPreview).replace(/</g, '\\u003c') + ');if(window.__dshTavernHelperReady)window.__dshTavernHelperReady.then(install);else install();})();<\/script>' : '')
				+ (preparationRuntime && trustedCardMode ? '<script data-dsh-tavern-opening-host>(function(){const release=(' + sources.trustedHostFacade + ')(window.parent,window,10);window.addEventListener("pagehide",release,{once:true});window.addEventListener("unload",release,{once:true});})();<\/script>' : '')
				// Viewers without the execution lease still receive live variables. Legacy
				// message/status frames read parent.TavernHelper / parent.Mvu / parent.SillyTavern;
				// expose their Helper API below the shared script executor (-0.5 < 0).
				+ (!preparationRuntime && input && input.helperContext && (messageRuntime || input.persistent === true) && trustedCardMode ? '<script data-dsh-tavern-status-host>(function(){const release=(' + sources.trustedHostFacade + ')(window.parent,window,-0.5,["SillyTavern","TavernHelper","Mvu"],{virtualDom:' + String(frameNeedsVirtualDom) + '});window.addEventListener("pagehide",release,{once:true});window.addEventListener("unload",release,{once:true});})();<\/script>' : '')
				+ fontRuntime + '<script data-dsh-fork-hscroll>(' + sources.hScroll + ')(window,"bubble");<\/script>' + '</head><body class="no-blur">' + (input && input.helperContext && frameHasScript ? '<script data-dsh-tavern-legacy-composer>const createTavernFrameLifecycle=' + sources.frameLifecycle + ';(' + sources.legacyComposer + ')();<\/script>' : '') + (preparationRuntime ? preparationRuntime.body : '') + frameHtml + sizingRuntime + layoutNormalizer + (input && input.persistent ? "" : textColorRuntime) + zoomFrameReporter(reporter) + '<script data-dsh-tavern-touch>(' + sources.frameTouch + ')(' + token + ',' + sources.scrollTouchChain + ');<\/script>' + readyReporter + '</body></html>';
		}

        function startTavernHelperLoader(source) {
            // A multi-MB data URL can crash Chromium before the frame load event.
            // Keep the URL small and release its backing storage after evaluation.
            const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
            let released = false;
            function release() {
                if (released) return;
                released = true;
                URL.revokeObjectURL(url);
                window.removeEventListener("pagehide", release);
            }
            window.addEventListener("pagehide", release, { once: true });
            return import(url).finally(release);
        }
