		function isIgnoredTavernError(value) {
			return /failed to fetch/i.test(String(value && value.message || value || "").trim());
		}

		function sanitizeTavernModuleFailure(value) {
			if (!value || value.phase !== "module-load") return null;
			function url(raw) { try { const parsed = new URL(String(raw)); return /^https?:$/.test(parsed.protocol) ? (parsed.origin + parsed.pathname).slice(0, 500) : ""; } catch (_) { return ""; } }
			return { phase: "module-load", reason: ["offline", "http", "unknown"].includes(value.reason) ? value.reason : "unknown",
				message: String(value.message || "").replace(/https?:\/\/[^\s"'<>]+/gi, url).replace(/\b(?:Bearer|Basic)\s+[^\s"'<>]+/gi, "[REDACTED]").slice(0, 1000),
				references: (Array.isArray(value.references) ? value.references : []).slice(0, 8).map(url).filter(Boolean),
				resources: (Array.isArray(value.resources) ? value.resources : []).slice(0, 8).filter(function (entry) { return entry && Number.isInteger(entry.status) && entry.status >= 400 && entry.status <= 599; }).map(function (entry) { return { url: url(entry.url), status: entry.status }; }).filter(function (entry) { return entry.url; }) };
		}

		function redactErrorText(value) {
			return String(value || "")
				.replace(/\b(?:Bearer|Basic)\s+[^\s"'<>]+/gi, "[REDACTED]")
				.replace(/(Incorrect API key provided:\s*)[^\s"'<>]+/gi, "$1[REDACTED]")
				.replace(/([?&](?:api_?key|apikey|token|access_token|secret|auth|key)=)[^&\s"'<>]+/gi, "$1[REDACTED]");
		}

		function extractErrorHttpStatus(error) {
			if (!error || typeof error !== "object") return undefined;
			const candidates = [error.httpStatus, error.status, error.statusCode, error.details && error.details.httpStatus];
			for (const value of candidates) {
				const num = Number(value);
				if (Number.isInteger(num) && num >= 400 && num <= 599) return num;
			}
			return undefined;
		}

		function sanitizeTavernFailure(value) {
			if (!value || typeof value !== "object" || typeof value.message !== "string") return undefined;
			const details = value.details && typeof value.details === "object" ? {
				httpStatus: Number.isInteger(Number(value.details.httpStatus)) ? Number(value.details.httpStatus) : undefined,
				providerCode: typeof value.details.providerCode === "string" ? value.details.providerCode.slice(0, 120) : undefined,
				finishReason: typeof value.details.finishReason === "string" ? value.details.finishReason.slice(0, 120) : undefined,
				blockReason: typeof value.details.blockReason === "string" ? value.details.blockReason.slice(0, 120) : undefined
			} : undefined;
			return {
				category: typeof value.category === "string" ? value.category.slice(0, 80) : undefined,
				stage: typeof value.stage === "string" ? value.stage.slice(0, 80) : undefined,
				code: typeof value.code === "string" ? value.code.slice(0, 120) : undefined,
				message: redactErrorText(value.message).slice(0, 500),
				details: details
			};
		}

		const tavernErrorHub = (function () {
			const storageKey = "dsh-tavern:error-history:v1";
			function loadItems() {
				try {
					const value = JSON.parse(window.sessionStorage.getItem(storageKey) || "[]");
					return Array.isArray(value) ? value.filter(function (item) {
						return item && typeof item.id === "string" && typeof item.source === "string" && typeof item.message === "string" && (item.code === undefined || typeof item.code === "string");
					}).slice(0, 1).map(function (item) {
						return Object.assign({}, item, {
							message: redactErrorText(item.message),
							httpStatus: extractErrorHttpStatus(item),
							providerCode: typeof item.providerCode === "string" ? item.providerCode.slice(0, 120) : undefined,
							reason: typeof item.reason === "string" ? redactErrorText(item.reason).slice(0, 500) : undefined,
							failure: sanitizeTavernFailure(item.failure),
							moduleFailure: sanitizeTavernModuleFailure(item.moduleFailure)
						});
					}) : [];
				} catch (_) { return []; }
			}
			let items = loadItems();
			let sequence = Date.now();
			const listeners = new Set();
			function emit() {
				try { window.sessionStorage.setItem(storageKey, JSON.stringify(items)); } catch (_) {}
				listeners.forEach(function (listener) { listener(items.slice()); });
			}
			return {
				getSnapshot: function () { return items.slice(); },
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
				report: function (source, error) {
					if (isIgnoredTavernError(error) && !error?.dshTavernModuleFailure) return;
					// A validator's field path (error.path) stays with the raw text the 调试视图 shows and copies.
					const fieldPath = error && typeof error === "object" && typeof error.path === "string" && /^\$[\w.$[\]-]*$/.test(error.path) ? error.path : "";
					const message = (redactErrorText(error && error.message || error || "").trim() + (fieldPath ? "（" + fieldPath + "）" : "")).trim();
					if (!message) return;
					const code = error && typeof error === "object" && error.code ? String(error.code) : "";
					const httpStatus = extractErrorHttpStatus(error);
					const providerCode = error && typeof error === "object" && typeof (error.providerCode || error.details?.providerCode) === "string"
						? String(error.providerCode || error.details.providerCode).slice(0, 120) : undefined;
					const reason = error && typeof error === "object" && typeof error.reason === "string"
						? redactErrorText(error.reason).slice(0, 500) : undefined;
					const failure = sanitizeTavernFailure(error && typeof error === "object" ? error.failure : undefined);
					tavernPlayEvents.emit("error", "");
					const scope = String(source || "DSH Tavern");
					const now = Date.now();
					const existing = items[0] && items[0].source === scope && items[0].message === message ? items[0] : null;
					if (existing) {
						items = [{ id: existing.id, source: scope, message: message, code: code, httpStatus: httpStatus ?? existing.httpStatus, providerCode: providerCode || existing.providerCode, reason: reason || existing.reason, failure: failure || existing.failure, firstAt: existing.firstAt, lastAt: now, count: existing.count + 1, moduleFailure: sanitizeTavernModuleFailure(error && error.dshTavernModuleFailure) || existing.moduleFailure }];
					} else {
						items = [{ id: "tavern-error-" + (++sequence), source: scope, message: message, code: code, httpStatus: httpStatus, providerCode: providerCode, reason: reason, failure: failure, firstAt: now, lastAt: now, count: 1, moduleFailure: sanitizeTavernModuleFailure(error && error.dshTavernModuleFailure) }];
					}
					emit();
				},
				dismiss: function (id) { items = items.filter(function (item) { return item.id !== id; }); emit(); },
				resolve: function (source, beforeAt) {
					if (!items[0] || items[0].source !== String(source || "")) return;
					const cutoff = Number(beforeAt);
					if (Number.isFinite(cutoff) && Number(items[0].lastAt) >= cutoff) return;
					items = [];
					emit();
				},
				clear: function () { items = []; emit(); }
			};
		})();

		// Stage, galgame and mod views sit inside core surfaces (the input dock, every reply). A render
		// failure there is reported and the view disappears; the chat, input and story keep working.
		let tavernStageBoundaryClass = null;
		// fallback: what stands in for the view after a failure (default: nothing).
		function tavernStageBoundary(label, element, fallback = null) {
			if (!tavernStageBoundaryClass) tavernStageBoundaryClass = class TavernStageBoundary extends React.Component {
				constructor(props) { super(props); this.state = { failed: false }; }
				static getDerivedStateFromError() { return { failed: true }; }
				componentDidCatch(error) { try { tavernErrorHub.report(this.props.label, error); } catch (_) { console.error(error); } }
				render() { return this.state.failed ? this.props.fallback : this.props.children; }
			};
			// Same key as the view: switching games remounts the boundary, so one game's failure stays there.
			return React.createElement(tavernStageBoundaryClass, { key: element && element.key, label: label, fallback: fallback }, element);
		}

		function usePersistentError(source) {
			const [error, setLocalError] = React.useState("");
			const lastReported = React.useRef("");
			const setError = React.useCallback(function (value) {
				const message = String(value && value.message || value || "");
				const visible = isIgnoredTavernError(message) ? "" : message;
				// the panel says it in plain Chinese; the raw text goes to the hub (调试视图 / 复制).
				setLocalError(visible ? playerErrorText(value) : "");
				if (!visible) tavernErrorHub.resolve(source);
				else if (visible !== lastReported.current) tavernErrorHub.report(source, value);
				lastReported.current = visible;
			}, [source]);
			return [error, setError];
		}

		function formatErrorTime(ts) {
			const date = new Date(ts);
			return String(date.getHours()).padStart(2, "0") + ":" + String(date.getMinutes()).padStart(2, "0") + ":" + String(date.getSeconds()).padStart(2, "0");
		}

		async function copyErrorText(text) {
			if (await copyTavernText(text)) return true;
			console.warn("dsh-tavern: 复制失败，请手动选择文本。\n" + text);
			return false;
		}

		// @include modules/confirm-dialog.js

		/**
		 * In-app replacement for window.prompt.
		 *
		 * Electron never implements window.prompt, so every previous caller failed
		 * silently on desktop: it returns undefined (or throws), so guards written as
		 * `value === null` fell through and the async caller swallowed the result.
		 * This uses a modal <dialog> instead, so it behaves identically on every client.
		 *
		 * Resolves with the trimmed value, or null when cancelled.
		 * options: { title, description, initialValue, placeholder, maxLength, confirmLabel, onSubmit }
		 * When onSubmit is supplied the dialog stays open showing busy/error state until
		 * it settles, which preserves the previous "save, then close" semantics.
		 */
		function askTavernText(options) {
			const opts = options && typeof options === "object" ? options : {};
			if (typeof document === "undefined") return Promise.resolve(null);
			return new Promise(function (resolve) {
				const dialog = document.createElement("dialog");
				dialog.className = "dsh-tavern-prompt";
				dialog.setAttribute("aria-label", String(opts.title || (globalThis.__dshTavernT?.("errorCenter.e8850440") ?? "输入")));

				const panel = document.createElement("div");
				panel.className = "dsh-tavern-prompt-panel";

				const title = document.createElement("div");
				title.className = "dsh-tavern-prompt-title";
				title.textContent = String(opts.title || (globalThis.__dshTavernT?.("errorCenter.e8850440") ?? "输入"));
				panel.append(title);

				if (opts.description) {
					const description = document.createElement("div");
					description.className = "dsh-tavern-question-sub";
					description.textContent = String(opts.description);
					panel.append(description);
				}

				const input = document.createElement("input");
				input.type = "text";
				input.className = "dsh-tavern-prompt-input";
				input.autocomplete = "off";
				input.spellcheck = false;
				input.value = opts.initialValue === undefined || opts.initialValue === null ? "" : String(opts.initialValue);
				if (opts.placeholder) input.placeholder = String(opts.placeholder);
				const maxLength = Number(opts.maxLength);
				input.maxLength = Number.isFinite(maxLength) && maxLength > 0 ? maxLength : 200;
				panel.append(input);

				const errorLine = document.createElement("div");
				errorLine.className = "dsh-tavern-prompt-error";
				errorLine.setAttribute("role", "alert");
				errorLine.hidden = true;
				panel.append(errorLine);

				const actions = document.createElement("div");
				actions.className = "dsh-tavern-prompt-actions";
				const cancelButton = document.createElement("button");
				cancelButton.type = "button";
				cancelButton.className = "dsh-tavern-btn";
				cancelButton.textContent = (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消");
				const confirmButton = document.createElement("button");
				confirmButton.type = "button";
				confirmButton.className = "dsh-tavern-btn";
				const confirmLabel = String(opts.confirmLabel || (globalThis.__dshTavernT?.("common.b56d9ac6") ?? "确认"));
				confirmButton.textContent = confirmLabel;
				actions.append(cancelButton, confirmButton);
				panel.append(actions);

				dialog.append(panel);

				let settled = false;
				let busy = false;
				function finish(value) {
					if (settled) return;
					settled = true;
					dialog.close();
					resolve(value);
				}
				function cancel() { if (!busy) finish(null); }
				function setBusy(next) {
					busy = next;
					input.disabled = next;
					cancelButton.disabled = next;
					confirmButton.disabled = next || (!opts.allowEmpty && input.value.trim() === "");
					confirmButton.textContent = next ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : confirmLabel;
				}
				async function submit() {
					if (busy) return;
					const value = input.value.trim();
					if (value === "" && !opts.allowEmpty) return;
					if (typeof opts.onSubmit !== "function") { finish(value); return; }
					errorLine.hidden = true;
					setBusy(true);
					try { await opts.onSubmit(value); finish(value); }
					catch (error) {
						setBusy(false);
						errorLine.textContent = playerErrorText(error);
						errorLine.hidden = false;
						input.focus();
					}
				}

				input.addEventListener("input", function () { if (!busy) confirmButton.disabled = !opts.allowEmpty && input.value.trim() === ""; });
				input.addEventListener("keydown", function (event) {
					// 部分 WebKit 在确认选字时先结束 composition；229 仍表示本次按键属于输入法。
					if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
					event.preventDefault();
					void submit();
				});
				cancelButton.addEventListener("click", cancel);
				confirmButton.addEventListener("click", function () { void submit(); });
				// <dialog> covers the viewport, so backdrop clicks target the element itself.
				dialog.addEventListener("click", function (event) { if (event.target === dialog) cancel(); });
				dialog.addEventListener("cancel", function (event) { event.preventDefault(); cancel(); });
				dialog.addEventListener("close", function () {
					dialog.remove();
					if (!settled) { settled = true; resolve(null); }
				}, { once: true });

				document.body.append(dialog);
				setBusy(false);
				dialog.showModal();
				input.focus();
				if (typeof input.select === "function") input.select();
			});
		}

		// 桌面查看、复制时可暂停。手机按首次上报计时，触屏焦点、重复上报和刷新都不续时。
		const ERROR_AUTO_DISMISS_MS = 5000;
		const MOBILE_ERROR_AUTO_DISMISS_MS = 3000;
		const ERROR_COPY_FEEDBACK_MS = 2000;

		function TavernErrorCenter() {
			const current = React.useSyncExternalStore(tavernErrorHub.subscribe, () => tavernErrorHub.getSnapshot()[0]);
			const mobile = Boolean(window.DshTavernNative) || narrowLayout();
			const debugView = typeof document !== "undefined" && !!document.body && document.body.classList.contains("dsh-fork-debug");
			const [paused, setPaused] = React.useState(false);
			const [detailsOpen, setDetailsOpen] = React.useState(debugView);
			const [copyState, setCopyState] = React.useState("");
			const currentId = current ? current.id : "";
			const stamp = mobile ? current?.firstAt ?? current?.lastAt : current?.lastAt;
			const hold = !mobile && (paused || detailsOpen || copyState !== "");
			const expires = mobile ? (Number(stamp) || 0) + MOBILE_ERROR_AUTO_DISMISS_MS : 0;
			React.useEffect(function () {
				setDetailsOpen(debugView);
				setCopyState("");
			}, [currentId, debugView]);
			React.useEffect(function () {
				if (!currentId || hold) return;
				const dismiss = () => tavernErrorHub.dismiss(currentId);
				const delay = mobile ? Math.min(MOBILE_ERROR_AUTO_DISMISS_MS, expires - Date.now()) : ERROR_AUTO_DISMISS_MS;
				if (delay <= 0) return dismiss();
				const timer = setTimeout(dismiss, delay);
				// WebViews can suspend timers while backgrounded.
				const checkExpiry = () => { if (Date.now() >= expires) dismiss(); };
				if (mobile) document.addEventListener("visibilitychange", checkExpiry);
				return function () {
					clearTimeout(timer);
					if (mobile) document.removeEventListener("visibilitychange", checkExpiry);
				};
			}, [currentId, stamp, hold, mobile, expires]);
			React.useEffect(function () {
				if (copyState !== "copied") return;
				const timer = setTimeout(function () { setCopyState(""); }, ERROR_COPY_FEEDBACK_MS);
				return function () { clearTimeout(timer); };
			}, [copyState]);
			if (!current || (mobile && Date.now() >= expires)) return null;
			const h = React.createElement;
			const item = current;
			const said = playerErrorText(item);
			const rawMeta = [...new Set([item.httpStatus ? "HTTP " + item.httpStatus : "", item.code, item.providerCode])].filter(part => part && !item.message.includes(part)).join(" · ");
			const rawLine = (rawMeta ? rawMeta + ": " : "") + item.message;
			const text = "[" + formatErrorTime(item.lastAt) + "] " + item.source + (item.count > 1 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("errorCenter.61a4dad1", { p0: item.count }) : ("（重复 " + item.count + " 次）")) : "")
				+ (said && said !== rawLine && said !== item.message ? "\n" + said : "")
				+ "\n" + rawLine
				+ (item.moduleFailure ? "\n" + JSON.stringify(item.moduleFailure, null, 2) : "");
			const copyLabel = copyState === "copied"
				? (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制")
				: (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制");
			function handleCopy() {
				void copyErrorText(text).then(function (ok) {
					if (ok) { setCopyState("copied"); }
					else { setCopyState("failed"); setDetailsOpen(true); }
				});
			}
			const panel = h("section", {
				className: "dsh-tavern-error-center fk-surface",
				"data-level": "popover",
				role: "region",
				"aria-label": (globalThis.__dshTavernT?.("errorCenter.9f571182") ?? "DSH Tavern 错误记录"),
				onMouseEnter: function () { setPaused(true); },
				onMouseLeave: function () { setPaused(false); },
				onFocus: function () { setPaused(true); },
				onBlur: function (event) { if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false); }
			},
				h("div", { className: "dsh-tavern-error-center-head" }, h("span", null, (globalThis.__dshTavernT?.("errorCenter.c89853ea") ?? "最新错误")), h("button", { type: "button", className: "dsh-tavern-btn", onClick: handleCopy }, copyLabel), h("button", { type: "button", className: "dsh-tavern-btn", onClick: tavernErrorHub.clear }, (globalThis.__dshTavernT?.("common.7b15e5e8") ?? "清除"))),
				h("div", { className: "dsh-tavern-error-list" }, h("article", { className: "dsh-tavern-error-item", key: item.id },
					h("div", { className: "dsh-tavern-error-meta" }, h("span", null, item.source), item.count > 1 ? h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("errorCenter.8695ec5c", { p0: item.count }) : ("重复 " + item.count + " 次"))) : null, h("time", { dateTime: new Date(item.lastAt).toISOString() }, formatErrorTime(item.lastAt))),
					h("div", { className: "dsh-tavern-error-message" }, said),
					copyState === "failed" ? h("div", { className: "dsh-tavern-error-copy-hint", role: "status" }, (globalThis.__dshTavernT?.("imageCardGallery.06f128b3") ?? "复制失败，请选中下方内容手动复制")) : null,
					item.moduleFailure ? h("div", { className: "dsh-tavern-error-actions" }, h("button", { type: "button", className: "dsh-tavern-btn", onClick: function () { window.location.reload(); } }, (globalThis.__dshTavernT?.("errorCenter.efb76932") ?? "刷新页面重试"))) : null,
					h("details", {
						className: item.moduleFailure ? "dsh-tavern-error-details dsh-tavern-module-error-details" : "dsh-tavern-error-details",
						open: detailsOpen,
						onToggle: function (event) { setDetailsOpen(Boolean(event.currentTarget.open)); }
					},
						h("summary", null, (globalThis.__dshTavernT?.("errorCenter.faea8c1d") ?? "查看详情")),
						item.moduleFailure ? h("div", { className: "dsh-tavern-error-module-block" },
							h("pre", { className: "dsh-tavern-error-raw" }, (globalThis.__dshTavernT?.("errorCenter.8fec2363") ?? "阶段：模块加载\n原因：") + ({ offline: (globalThis.__dshTavernT?.("errorCenter.041c0723") ?? "浏览器离线"), http: (globalThis.__dshTavernT?.("errorCenter.d54f6920") ?? "依赖请求返回 HTTP 错误"), unknown: (globalThis.__dshTavernT?.("errorCenter.f234b4fa") ?? "浏览器未提供确切原因") }[item.moduleFailure.reason] || (globalThis.__dshTavernT?.("common.d9c32a4c") ?? "未知")) + (globalThis.__dshTavernT?.("errorCenter.c4394c32") ?? "\n浏览器信息：") + (item.moduleFailure.message || (globalThis.__dshTavernT?.("common.071fb244") ?? "未提供")) + (globalThis.__dshTavernT?.("errorCenter.e2cacea9") ?? "\n脚本引用（不代表已确认失败）：\n") + (item.moduleFailure.references || []).join("\n") + (globalThis.__dshTavernT?.("errorCenter.427d7744") ?? "\n同期失败资源（浏览器可见范围）：\n") + (item.moduleFailure.resources || []).map(function (entry) { return entry.url + " — HTTP " + entry.status; }).join("\n")),
							h("p", { className: "dsh-tavern-error-copy-hint" }, (globalThis.__dshTavernT?.("errorCenter.81008e4e") ?? "刷新将重新初始化页面脚本，请先保存未提交的输入。"))
						) : null,
						h("pre", { className: "dsh-tavern-error-raw" }, text)
					)
				))
			);
			// 手机端的侧栏是抽屉：宿主的 _sidebarCol 带 transform（收起时 translate3d(-101%) + visibility: hidden），
			// 于是 position: fixed 的包含块变成抽屉本身，面板跟着抽屉滑出屏幕——正文界面里看不到，
			// 只有拉开左侧栏才出现。挂到 body 上，面板始终相对视口定位，出错当场就浮在正文上面。
			return typeof ReactDOM !== "undefined" && ReactDOM && typeof ReactDOM.createPortal === "function" && typeof document !== "undefined" && document.body
				? ReactDOM.createPortal(panel, document.body)
				: panel;
		}
