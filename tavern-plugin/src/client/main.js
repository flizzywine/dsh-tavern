// @include android-web-polyfills.js
window.__ModuleLoader__.load({
	id: "dsh-tavern-plugin",
	// Parenthesized: V8 compiles this 6 MB factory with the off-thread streamed script instead of
	// lazily re-parsing all of it on the main thread when the loader first calls it (~57 ms per load).
	factory: ((require) => {
		var module = { exports: {} };
		var exports = module.exports;
			Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
			let React = require("react");
			let DshUi = require("@deepseek-ai/dsh-client-ui-primitives");
			// portals the sidebar theme menu into the host logo row.
			let ReactDOM = (function () { try { return require("react-dom"); } catch (_) { return null; } })();
			let ReactDOMClient = (function () { try { return require("react-dom/client"); } catch (_) { return ReactDOM; } })();
			const tavernModernUi = (function () {
				if (!React || typeof React.createContext !== "function") return null;
				function modernRequire(id) {
					if (id === "react") return React;
					if (id === "react-dom") return ReactDOM;
					if (id === "react/jsx-runtime" || id === "react/jsx-dev-runtime") {
						try {
							const rt = require(id);
							if (rt && typeof rt.jsx === "function") return rt;
						} catch (_) {}
						const jsx = function (type, props, key) {
							if (key === undefined) return React.createElement(type, props);
							return React.createElement(type, Object.assign({}, props, { key: key }));
						};
						const jsxs = function (type, { children, ...props }, key) {
							if (key !== undefined) props.key = key;
							return React.createElement(type, props, ...children);
						};
						return { Fragment: React.Fragment, jsx: jsx, jsxs: jsxs, jsxDEV: jsx };
					}
					return require(id);
				}
				return (__TAVERN_MODERN_UI_FACTORY__)(modernRequire);
			})();

		// @include i18n.js

		// @include crypto-digest.js
		// http on a LAN address is not a secure context: no crypto.subtle, no crypto.randomUUID.
		if (typeof window !== "undefined") installTavernCryptoSubtlePolyfill(window);
		// @include-protocol random-id.cjs
		// @include host/selectors.js
		// @include stylesheet.js
        // @include surfaces.cjs
		// @include hscroll.js
		if (typeof document !== "undefined") { installTavernStylesheet(document, __TAVERN_BUNDLED_CSS__, __TAVERN_FEATURE_CSS__, __TAVERN_UI_TOKENS_CSS__, __TAVERN_UI_KIT_CSS__);  }
		// @include hidden-confirms.js
		// @include spinner.js
		// @include panel-loading.cjs
		// @include wait-lines.js
		// @include jump-latest.js
		// @include ui/primitives.js
		// @include inline-field.js
		// @include image-viewer.js
		// @include data-picker.js
		// @include mod-config-ui.js
		// @include spine-runtime-entry.js

		// `dsh-tavern-shell-active` gates every Tavern rule that touches host chrome.
		// It used to be added only when the left sidebar mounted. On a phone that
		// sidebar is a drawer, so the class never appeared: the header cell fell back
		// to the host's `display: none` and the whole top bar vanished, while the
		// host's own corner buttons stayed. Mark the document as soon as the Tavern
		// client loads, independently of which panels are mounted.
		function markTavernShellActive() {
			if (typeof document === "undefined") return;
			const mark = function () {
				if (document.body && !document.body.classList.contains("dsh-tavern-shell-active")) {
					document.body.classList.add("dsh-tavern-shell-active");
				}
			};
			if (document.body) mark();
			else document.addEventListener("DOMContentLoaded", mark, { once: true });
		}
		markTavernShellActive();


		// @include foreground.js
		// @include-domain mvu-visibility.js
		// @include modules/mobile-shell.js
		// @include tab-icons.js
		// @include settings-nav-icons.js
		// @include variable-bindings.cjs
		// @include pack-transport.js
		// @include asset-pack-binding.js
		// @include-shared canvas-empty.cjs
		// @include asset-pack-ui.js
		// @include figure-color-contrast.js

		function isPlayMode(mode) {
			return mode === "story" || mode === "script";
		}
		function groupOfMode(mode) {
			return isPlayMode(mode || "story") ? "play" : "card";
		}
		function playModeOfCard(card) {
			return card && card.script ? "script" : "story";
		}
		function modeLabel(mode) {
			return mode === "script" ? (globalThis.__dshTavernT?.("common.16d62386") ?? "剧本") : mode === "card" ? (globalThis.__dshTavernT?.("common.46b64b21") ?? "卡片") : (globalThis.__dshTavernT?.("main.b8bfe646") ?? "故事");
		}

		function ascii(bytes, off, len) {
			let s = "";
			for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[off + i]);
			return s;
		}

		// A card's cover. The page keeps an image it has shown under its address, so a cover changed here
		// (new picture, card updated) gets a fresh address: noteTavernCardCoverChanged(path).
		const tavernCardCoverRevisions = new Map();
		function tavernCardImageUrl(path) {
			const revision = tavernCardCoverRevisions.get(path);
			return "/api/dsh-tavern/card-image?path=" + encodeURIComponent(path) + (revision ? "&v=" + revision : "");
		}
		function noteTavernCardCoverChanged(path) { tavernCardCoverRevisions.set(path, (tavernCardCoverRevisions.get(path) || 0) + 1); }

		function bytesToBase64(bytes) {
			let binary = "";
			for (let offset = 0; offset < bytes.length; offset += 32768) {
				binary += String.fromCharCode.apply(null, bytes.subarray(offset, Math.min(bytes.length, offset + 32768)));
			}
			return btoa(binary);
		}

		// @include interaction-diagnostics.js
		const tavernInteractionDiagnostics = createInteractionDiagnostics(window);

		// @include text-resource-file.js
		// @include download.js
		// @include clipboard.js

		// @include modules/card-password.js
		// @include modules/task-poll.js
		/** Upload card files as raw bytes. A card carrying another version of an installed pack asks first. */
		async function importTavernCardFile(file, call, onProgress = () => {}) {
			let progress = beginTavernCardImportProgress(file.name);
			const report = value => { progress?.update(value); onProgress(value); };
			try {
				if (!isTavernCardPackArchive(file)) return await commitTavernCardFile(file, null, call, { report });
				const staged = await previewTavernCardArchive(file, call, report);
				let packDecisions = {};
				if (staged.packs.length || staged.packNotices?.length || staged.scriptPacks?.length) {
					progress.close(); progress = null;
					const way = await askTavernCardPackWay(file, staged);
					if (!way) {
						await call("discardCardUpload", { uploadId: staged.uploadId }).catch(() => {});
						throw Object.assign(new Error((globalThis.__dshTavernT?.("common.598c9bb5") ?? "已取消人物卡导入")), { code: 'TAVERN_CARD_IMPORT_CANCELLED' });
					}
					packDecisions = tavernCardPackDecisions(staged.packs, way);
					progress = beginTavernCardImportProgress(file.name);
				}
				report((globalThis.__dshTavernT?.("main.5f3c2183") ?? "正在导入素材…"));
				return await commitTavernCardFile(file, staged, call, { packDecisions });
			} finally { progress?.close(); }
		}
		/** CHARX and DSH cards: archives that can carry packs, read by the server before they are imported. */
		function isTavernCardPackArchive(file) { return /\.(dshcard|charx)$/i.test(String(file.name || "")); }
		async function uploadTavernCardFile(file, report, call) {
			report(isTavernCardPackArchive(file) ? (globalThis.__dshTavernT?.("main.dddd822b") ?? "正在上传卡包…") : (globalThis.__dshTavernT?.("main.430d269e") ?? "正在上传人物卡…"));
			const route = '/api/dsh-tavern/card-upload';
			async function upload(url, body) {
				const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body });
				let reply = null;
				try { reply = await response.json(); } catch (_error) {}
				if (!reply?.ok) throw new Error(reply?.error || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4de32a66", { p0: response.status }) : ('上传失败（HTTP ' + response.status + '）')));
				return reply;
			}
			if (!isTavernCardPackArchive(file) || !(file.size > 1024 ** 3)) return (await upload(route, file)).uploadId;
			const chunkSize = 16 * 1024 ** 2;
			let uploadId;
			try {
				for (let offset = 0; offset < file.size; offset += chunkSize) {
					const end = Math.min(offset + chunkSize, file.size);
					const query = new URLSearchParams({ purpose: 'card-archive', size: file.size, offset });
					if (uploadId) query.set('uploadId', uploadId);
					const reply = await upload(route + '?' + query, file.slice(offset, end));
					uploadId = reply.uploadId;
					if (reply.size !== end) throw new Error((globalThis.__dshTavernT?.("main.b41a3b95") ?? "卡包上传进度不一致，请重新导入"));
					report((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.eab98942", { p0: Math.floor(end / file.size * 100) }) : ('正在上传卡包… ' + Math.floor(end / file.size * 100) + '%')));
				}
				return uploadId;
			} catch (error) {
				if (uploadId) await call('discardCardUpload', { uploadId }).catch(() => {});
				throw error;
			}
		}
		/** A CHARX or DSH card uploaded and read before it is imported or replaces a card: {uploadId, password?, card: {name,
		 * version, cover}, packs: the installed packs it carries another version of}. The upload is discarded on failure or cancel. */
		async function previewTavernCardArchive(file, call, report = () => {}) {
			const uploadId = await uploadTavernCardFile(file, report, call);
			let password;
			try {
				const preview = await importTavernPasswordCard(value => {
					password = value;
					report(value === undefined ? (globalThis.__dshTavernT?.("main.8fb8e8ef") ?? "正在读取卡包…") : (globalThis.__dshTavernT?.("main.001df323") ?? "正在校验密码…"));
					return call("previewCardUpload", { uploadId, name: file.name, ...(value === undefined ? {} : { password: value }) });
				}, file.name, null, options => {
					report((globalThis.__dshTavernT?.("main.fb52e53d") ?? "等待输入密码…"));
					return askTavernCardPassword(options);
				});
				return { uploadId, ...(password === undefined ? {} : { password }), card: preview.card, packs: preview.packs, packNotices: preview.packNotices, scriptPacks: preview.scriptPacks };
			} catch (error) { await call("discardCardUpload", { uploadId }).catch(() => {}); throw error; }
		}
		/** Import a new upload, or commit an archive already uploaded for preview. */
		async function commitTavernCardFile(file, staged, call, { replacePath, packDecisions, report = () => {} } = {}) {
			if (/\.(dshcard|charx)\.png$/i.test(String(file.name || ''))) throw new Error((globalThis.__dshTavernT?.("main.b5d098b9") ?? "卡包请使用 .dshcard 文件"));
			const uploadId = staged?.uploadId ?? await uploadTavernCardFile(file, report, call);
			if (!staged) report((globalThis.__dshTavernT?.("common.cd74f096") ?? "正在导入…"));
			try {
				return await call("importCardUpload", { uploadId, name: file.name, ...(replacePath ? { replacePath } : {}), ...(staged?.password === undefined ? {} : { password: staged.password }), packDecisions: packDecisions || {}, previewed: Boolean(staged?.card), acceptMissingPacks: Boolean(staged?.packNotices?.length), acceptScripts: Boolean(staged?.scriptPacks?.length) });
			} catch (error) {
				if (!staged) await call("discardCardUpload", { uploadId }).catch(() => {});
				throw error;
			}
		}
		/** What a card file brought into its character material, for the import notice. */
		function tavernCardAssetNotice(assets, card) {
			const extra = [];
			if (card && card.plugins && card.plugins.length) extra.push(card.pluginError ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.82d76de3", { p0: card.pluginError }) : ("卡内插件没有启用：" + card.pluginError)) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.7266bac2", { p0: card.plugins.map(function (plugin) { return plugin.name; }).join("、") }) : ("卡内插件 " + card.plugins.map(function (plugin) { return plugin.name; }).join("、") + " 已启用")));
			if (card && card.startDefaults) extra.push((globalThis.__dshTavernT?.("main.6d174b48") ?? "用这张卡开新局时默认") + (card.startDefaults.preset ? (globalThis.__dshTavernT?.("main.ed738bc8") ?? "使用卡里的预设「") + card.startDefaults.preset.replace(/\.json$/i, "") + "」" + (card.startDefaults.settings ? (globalThis.__dshTavernT?.("main.f5a6cb03") ?? "和推荐设置") : "") : (globalThis.__dshTavernT?.("main.981959f8") ?? "使用卡里的推荐设置")) + (globalThis.__dshTavernT?.("main.aed2293e") ?? "，开局后可在本局设置里改"));
			if (card && card.packs && card.packs.length) extra.push((globalThis.__dshTavernT?.("main.a252b27e") ?? "素材包 ") + card.packs.map(function (pack) { return pack.title || pack.id; }).join("、") + (card.packs.some(function (pack) { return pack.reused; }) ? (globalThis.__dshTavernT?.("main.67ddbd7e") ?? "（已有的包直接复用）") : ""));
			// What could not go into the asset library (the stage reads packs from there).
			if (card && card.libraryNotices && card.libraryNotices.length) extra.push(card.libraryNotices.join("；"));
			const base = tavernCardAssetText(assets);
			return [base].concat(extra).filter(Boolean).join("；");
		}
		function tavernCardAssetText(assets) {
			if (!assets) return "";
			if (assets.error) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.9678f278", { p0: assets.error }) : ("角色素材导入失败：" + assets.error));
			const parts = [];
			if (assets.sprites) parts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.e99a5452", { p0: assets.sprites }) : (assets.sprites + " 张立绘")));
			if (assets.backgrounds) parts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.c442d3af", { p0: assets.backgrounds }) : (assets.backgrounds + " 张背景")));
			if (assets.avatars) parts.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.76f998a8", { p0: assets.avatars }) : (assets.avatars + " 个头像")));
			const notes = parts.length ? [(globalThis.__dshTavernT ? globalThis.__dshTavernT("main.8cb162e2", { p0: parts.join("、") }) : ("带入" + parts.join("、")))] : [];
			const unmatched = assets.unmatched || [];
			if (unmatched.length) notes.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.68c60fed", { p0: unmatched.length, p1: unmatched.slice(0, 5).join("、"), p2: unmatched.length > 5 ? "…" : "" }) : (unmatched.length + " 个表情名未识别（" + unmatched.slice(0, 5).join("、") + (unmatched.length > 5 ? "…" : "") + "），已保留，导出 CHARX 时写回")));
			else if (assets.kept) notes.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.925ec5b8", { p0: assets.kept }) : ("另有 " + assets.kept + " 个素材原样保留，导出 CHARX 时写回")));
			if (assets.skipped) notes.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.0d0d760e", { p0: assets.skipped }) : (assets.skipped + " 个素材读不到，已跳过")));
			return notes.join("；");
		}

		// Drop and the file input enter the same preview, password and import flow.
		function tavernCardDropHandlers(importFiles) {
			return {
				onDragOver(event) { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); },
				onDrop(event) {
					if (!event.dataTransfer.types.includes('Files')) return;
					event.preventDefault();
					void importFiles(Array.from(event.dataTransfer.files));
				}
			};
		}
		function useTavernCardDrop(importFiles, enabled = true) {
			const [dragging, setDragging] = React.useState(false);
			const depthRef = React.useRef(0);
			const reset = React.useCallback(function () {
				depthRef.current = 0;
				setDragging(false);
			}, []);
			React.useEffect(function () {
				if (!enabled) reset();
			}, [enabled, reset]);
			React.useEffect(function () {
				if (!dragging || typeof window === 'undefined') return;
				function onKeyDown(event) { if (event.key === 'Escape') reset(); }
				function onWindowDragLeave(event) { if (!event.relatedTarget) reset(); }
				window.addEventListener('blur', reset);
				window.addEventListener('dragend', reset);
				window.addEventListener('drop', reset);
				window.addEventListener('dragleave', onWindowDragLeave);
				window.addEventListener('keydown', onKeyDown);
				return function () {
					window.removeEventListener('blur', reset);
					window.removeEventListener('dragend', reset);
					window.removeEventListener('drop', reset);
					window.removeEventListener('dragleave', onWindowDragLeave);
					window.removeEventListener('keydown', onKeyDown);
				};
			}, [dragging, reset]);
			function hasFiles(event) {
				const types = event && event.dataTransfer && event.dataTransfer.types;
				return Boolean(types && typeof types.includes === 'function' ? types.includes('Files') : types && Array.prototype.indexOf.call(types, 'Files') >= 0);
			}
			const handlers = enabled ? {
				onDragEnter(event) {
					if (!hasFiles(event)) return;
					event.preventDefault();
					depthRef.current += 1;
					if (depthRef.current === 1) setDragging(true);
				},
				onDragOver(event) {
					if (!hasFiles(event)) return;
					event.preventDefault();
					if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
					if (!dragging) { depthRef.current = Math.max(1, depthRef.current); setDragging(true); }
				},
				onDragLeave(event) {
					if (!hasFiles(event)) return;
					if (!event.relatedTarget) { reset(); return; }
					depthRef.current = Math.max(0, depthRef.current - 1);
					if (depthRef.current === 0) setDragging(false);
				},
				onDrop(event) {
					if (!hasFiles(event)) return;
					event.preventDefault();
					reset();
					const files = Array.from(event.dataTransfer.files || []);
					if (files.length) void importFiles(files);
				}
			} : {};
			const h = React.createElement;
			const overlay = dragging && enabled ? h('div', { className: 'dsh-tavern-drop-overlay', 'aria-hidden': true },
				h('div', { className: 'dsh-tavern-drop-card' },
					h('span', { className: 'dsh-tavern-drop-icon' }, typeof dshCardIcon === 'function' ? dshCardIcon('download', 26) : null),
					h('span', { className: 'dsh-tavern-drop-title' }, (globalThis.__dshTavernT?.("cardDrop.title") ?? "松开导入人物卡")),
					h('span', { className: 'dsh-tavern-drop-sub' }, (globalThis.__dshTavernT?.("cardDrop.sub") ?? "支持 PNG、JSON、CHARX、DSHCARD 与卡片 ZIP，可一次拖入多个文件")))) : null;
			return { dragging: dragging && enabled, handlers, overlay };
		}
		function tavernCardImportError(error) {
			const message = String(error?.message || error);
			if (error?.code === 'TAVERN_ZIP_INVALID' || /\p{Script=Han}/u.test(message)) return message;
			return playerErrorText(error, {codes:{ENOSPC:(globalThis.__dshTavernT?.("main.c89d7c8e") ?? "磁盘空间不够，未能导入；请腾出空间后再试"), EACCES:(globalThis.__dshTavernT?.("main.ee3eb808") ?? "无法读取或写入卡片文件，请检查文件和酒馆目录的权限")}, fallback:(globalThis.__dshTavernT?.("main.92fa855f") ?? "无法读取人物卡，请确认文件类型正确，或重新获取完整文件后再试。")});
		}

		async function importTavernCardSelection(picked, call, { cardZip, onProgress, onTransfer } = {}) {
			const failures = [], notices = [];
			const misplaced = picked.filter(function (file) { return misplacedFileHint(file, false); });
			for (const file of misplaced) failures.push({ name: file.name, plain: true, message: misplacedFileHint(file, false) });
			picked = picked.filter(function (file) { return misplaced.indexOf(file) < 0; });
			const { cards, zips } = cardZip ? await splitCardFiles(picked) : { cards: picked, zips: [] };
			let imported = 0, existing = 0, incomplete = 0, lastPath = "";
			for (const [index, file] of cards.entries()) {
				onProgress?.((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f0026272", { p0: index + 1, p1: cards.length, p2: file.name }) : ("正在导入 " + (index + 1) + "/" + cards.length + "：" + file.name)));
				try {
					const { card } = await importTavernCardFile(file, call, onTransfer);
					lastPath = card.path;
					if (card.status === "partial") {
						incomplete++;
						notices.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.3b4ea314", { p0: file.name, p1: card.libraryNotices.join("\n") }) : (file.name + "：素材未完整导入\n" + card.libraryNotices.join("\n"))));
					} else if (card.duplicate) {
						existing++;
						notices.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.1aa2730b", { p0: file.name, p1: card.name }) : (file.name + "：已在卡库中（「" + card.name + "」）")));
					} else {
						imported++;
						const notice = tavernCardAssetNotice(card.assets, card);
						if (notice) notices.push((cards.length > 1 ? file.name + "：" : "") + notice);
					}
				} catch (error) {
					if (error?.code === 'TAVERN_CARD_IMPORT_CANCELLED') notices.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.d3a129ec", { p0: file.name }) : (file.name + "：已取消")));
					else failures.push({ name: file.name, message: tavernCardImportError(error) });
				}
			}
			if (zips.length) {
				// The interactive ZIP sheet handles one archive at a time, after any password prompts.
				try { await cardZip.openFile(zips[0]); }
				catch (error) { failures.push({ name: zips[0].name, message: String(error?.message || error) }); }
				if (zips.length > 1) notices.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.3bbec773", { p0: zips.length - 1 }) : ("卡片 ZIP 每次处理一个，其余 " + (zips.length - 1) + " 个请单独选择。")));
			}
			const summary = cards.length || failures.length ? (globalThis.__dshTavernT?.("main.b3099af7") ?? "已导入 ") + imported + (globalThis.__dshTavernT?.("common.972cc4b6") ?? " 张")
				+ (existing ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.0fd7cd6c", { p0: existing }) : ("，" + existing + " 张已在卡库中")) : "")
				+ (incomplete ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.3ab1d21f", { p0: incomplete }) : ("，" + incomplete + " 张素材未完整导入")) : "")
				+ (failures.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.ab1efd63", { p0: failures.length }) : ("，" + failures.length + " 个文件失败")) : "") : "";
			if (failures.length) notices.unshift((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.fabe80c1", { p0: failures.map(file => file.name).join("、") }) : ("失败文件：" + failures.map(file => file.name).join("、"))));
			return { lastPath, failures: failures.map(file => file.plain ? file.message : file.name + "：" + file.message), summary: [summary, ...notices].filter(Boolean).join("\n") };
		}

		// A save or chat log picked in 「导入人物卡」 (and a card in 「导入存档」, sidebar.js) is told where it belongs, in one plain line.
		function misplacedFileHint(file, wantsSave) {
			const name = String(file && file.name || "").toLowerCase();
			if (wantsSave) return /\.(png|json|charx|dshcard|zip)$/.test(name) ? (globalThis.__dshTavernT?.("main.f7ea2cd0") ?? "这是人物卡文件，不是存档。请关闭后点「导入人物卡」导入。") : "";
			if (name.endsWith(".dshsave") || name.endsWith(".jsonl")) return (globalThis.__dshTavernT?.("main.6b6208cb") ?? "这是存档或聊天记录，不是人物卡。请改用「导入存档」导入。");
			if (name.endsWith(".dshtransfer")) return (globalThis.__dshTavernT?.("main.e2805513") ?? "这是备份包，不是人物卡。请在侧栏「导出与导入」里导入。");
			return "";
		}
		// No file filter on card import: macOS file dialogs (Chrome, Safari) grey out .dshcard and
		// .charx however the accept list names them, since the system knows no type for them.
		// The import checks the format and says what it accepts.
		const TAVERN_CARD_FILE_ACCEPT = undefined;

		async function inflatePngDeflate(compressed, maxBytes = 32 * 1024 * 1024) {
			if (typeof DecompressionStream !== "function") return null;
			const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate"));
			const reader = stream.getReader();
			const chunks = [];
			let total = 0;
			try {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					total += value.byteLength;
					if (total > maxBytes) {
						await reader.cancel().catch(() => {});
						return null;
					}
					chunks.push(value);
				}
			} catch (_) {
				return null;
			} finally {
				try { reader.releaseLock(); } catch (_) {}
			}
			const out = new Uint8Array(total);
			let offset = 0;
			for (const chunk of chunks) {
				out.set(chunk, offset);
				offset += chunk.byteLength;
			}
			return out;
		}

		function normalizeBrowserCardChunkBase64(bytes) {
			try {
				const decoder = new TextDecoder("utf-8");
				let text = decoder.decode(bytes);
				if (!text.trimStart().startsWith("{")) {
					const compact = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
					const raw = atob(compact.padEnd(Math.ceil(compact.length / 4) * 4, "="));
					const bin = new Uint8Array(raw.length);
					for (let i = 0; i < raw.length; i++) bin[i] = raw.charCodeAt(i);
					text = decoder.decode(bin);
				}
				const parsed = JSON.parse(text);
				if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return bytesToBase64(new TextEncoder().encode(text));
			} catch (_) {}
			return null;
		}

		function parseCardFile(file) {
			const name = String(file.name || "");
			if (name.toLowerCase().endsWith(".json")) {
				return file.text().then(function (text) { return { kind: "text", name: name, text: text }; });
			}
			// a card bundle ZIP picked here gets pointed at its own importer.
			const ZIP_CARD_HINT = (globalThis.__dshTavernT?.("main.85e4af42") ?? "这是卡 ZIP，请用「导入卡 ZIP」打开");
			if (name.toLowerCase().endsWith(".zip")) return Promise.reject(new Error(ZIP_CARD_HINT));
			return file.arrayBuffer().then(async function (buf) {
				const bytes = new Uint8Array(buf);
				if (bytes.length > 4 && ascii(bytes, 0, 4) === "PK\x03\x04") throw new Error(ZIP_CARD_HINT);
				if (bytes.length <= 8 || ascii(bytes, 0, 8) !== "\x89PNG\r\n\x1a\n") {
					throw new Error((globalThis.__dshTavernT?.("main.ca68c1fa") ?? "无法识别的人物卡文件（需要 PNG、JSON、CHARX 或 DSH 人物卡 .dshcard）"));
				}
				let b64 = null, hasV3 = false;
				let off = 8;
				while (off + 12 <= bytes.length) {
					const len = (((bytes[off] << 24) | (bytes[off + 1] << 16) | (bytes[off + 2] << 8) | bytes[off + 3])) >>> 0;
					const type = ascii(bytes, off + 4, 4);
					const dataOff = off + 8;
					const dataEnd = dataOff + len;
					if (dataEnd + 4 > bytes.length) throw new Error((globalThis.__dshTavernT?.("main.92fa855f") ?? "无法读取人物卡，请确认文件类型正确，或重新获取完整文件后再试。"));
					if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
						let nul = -1;
						const kwLimit = Math.min(dataEnd, dataOff + 80);
						for (let i = dataOff; i < kwLimit; i++) {
							if (bytes[i] === 0) { nul = i - dataOff; break; }
						}
						if (nul > 0) {
							const lower = ascii(bytes, dataOff, nul).toLowerCase();
							if (lower === "ccv3" || (!hasV3 && lower === "chara")) {
								let chunkBytes = null;
								const pos = dataOff + nul + 1;
								if (type === "tEXt") {
									chunkBytes = bytes.subarray(pos, dataEnd);
								} else if (type === "zTXt") {
									if (pos < dataEnd && bytes[pos] === 0) chunkBytes = await inflatePngDeflate(bytes.subarray(pos + 1, dataEnd));
								} else if (type === "iTXt") {
									if (pos + 2 <= dataEnd) {
										const compFlag = bytes[pos], compMethod = bytes[pos + 1];
										let langSep = -1;
										for (let i = pos + 2; i < dataEnd; i++) if (bytes[i] === 0) { langSep = i; break; }
										if (langSep >= 0) {
											let transSep = -1;
											for (let i = langSep + 1; i < dataEnd; i++) if (bytes[i] === 0) { transSep = i; break; }
											if (transSep >= 0) {
												const textSlice = bytes.subarray(transSep + 1, dataEnd);
												if (compFlag === 0) chunkBytes = textSlice;
												else if (compFlag === 1 && compMethod === 0) chunkBytes = await inflatePngDeflate(textSlice);
											}
										}
									}
								}
								const candidate = chunkBytes && normalizeBrowserCardChunkBase64(chunkBytes);
								if (candidate) {
									b64 = candidate;
									hasV3 = lower === "ccv3";
								}
							}
						}
					}
					if (type === "IEND") break;
					off = dataEnd + 4;
				}
				if (b64) return { kind: "png", name: name, b64: b64 };
				throw new Error((globalThis.__dshTavernT?.("main.9e6ae9ab") ?? "PNG 中未找到角色卡数据（chara/ccv3 文本块）"));
			});
		}

		const MOBILE_IMPORT_SORTS = Object.freeze([
			{ id: "modified-desc", label: (globalThis.__dshTavernT?.("main.ae437a46") ?? "修改时间 新→旧") },
			{ id: "modified-asc", label: (globalThis.__dshTavernT?.("main.5db61d85") ?? "修改时间 旧→新") },
			{ id: "name-asc", label: (globalThis.__dshTavernT?.("main.0c84905a") ?? "文件名 A→Z") },
			{ id: "name-desc", label: (globalThis.__dshTavernT?.("main.fb1bc16d") ?? "文件名 Z→A") },
			{ id: "size-desc", label: (globalThis.__dshTavernT?.("main.a5c9f295") ?? "大小 大→小") },
			{ id: "size-asc", label: (globalThis.__dshTavernT?.("main.6ab0f460") ?? "大小 小→大") },
			{ id: "png-first", label: (globalThis.__dshTavernT?.("main.fd084f56") ?? "PNG 优先") },
			{ id: "json-first", label: (globalThis.__dshTavernT?.("main.78f7c450") ?? "JSON 优先") }
		]);
		const MOBILE_IMPORT_SORT_STORAGE = "dsh-tavern-mobile-import-sort";
		const MOBILE_IMPORT_SORT_DEFAULT = "modified-desc";

		function mobileImportNameOf(file) {
			return String(file && file.name || "");
		}

		function mobileImportSizeText(bytes) {
			const size = Number(bytes);
			if (size >= 1024 ** 3) return (size / 1024 ** 3).toFixed(1) + " GB";
			if (size >= 1024 ** 2) return Math.ceil(size / 1024 ** 2) + " MB";
			return Math.ceil(size / 1024) + " KB";
		}

		/** What importing a pack ZIP did: the packs now in the asset library, and what is left for the player to decide there. */
		function mobileImportPackNote(name, result) {
			const packs = Array.isArray(result && result.packs) ? result.packs : [];
			const titles = function (status) { return packs.filter(function (pack) { return pack.status === status; }).map(function (pack) { return "「" + pack.title + "」"; }).join("、"); };
			const lines = [];
			if (titles("installed")) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.2144d5a8", { p0: name, p1: titles("installed") }) : (name + "：已装入素材库 " + titles("installed"))));
			if (titles("existing")) lines.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.0cd77dad", { p0: name, p1: titles("existing") }) : (name + "：素材库里已有 " + titles("existing"))));
			return lines.concat((result && result.notices) || []).join("\n");
		}

		function isMobileImportImage(name) {
			return /\.png$/i.test(String(name || ""));
		}

		function readMobileImportSort() {
			try {
				const stored = window.localStorage.getItem(MOBILE_IMPORT_SORT_STORAGE);
				if (MOBILE_IMPORT_SORTS.some(function (option) { return option.id === stored; })) return stored;
			} catch (_error) {}
			return MOBILE_IMPORT_SORT_DEFAULT;
		}

		function saveMobileImportSort(value) {
			try { window.localStorage.setItem(MOBILE_IMPORT_SORT_STORAGE, value); } catch (_error) {}
		}

		let mobileImportCollator = null;
		function mobileImportNameCompare(left, right) {
			const leftName = mobileImportNameOf(left);
			const rightName = mobileImportNameOf(right);
			if (mobileImportCollator === null) {
				try { mobileImportCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" }); }
				catch (_error) { mobileImportCollator = false; }
			}
			return mobileImportCollator ? mobileImportCollator.compare(leftName, rightName) : (leftName < rightName ? -1 : (leftName > rightName ? 1 : 0));
		}

		function sortMobileImportFiles(files, sort) {
			const items = files.slice();
			const byName = mobileImportNameCompare;
			const byExtension = function (jsonFirst) {
				return function (left, right) {
					const leftRank = isMobileImportImage(left.name) === jsonFirst ? 1 : 0;
					const rightRank = isMobileImportImage(right.name) === jsonFirst ? 1 : 0;
					return leftRank - rightRank || byName(left, right);
				};
			};
			if (sort === "modified-asc") items.sort(function (left, right) { return Number(left.modifiedAt) - Number(right.modifiedAt) || byName(left, right); });
			else if (sort === "name-asc") items.sort(byName);
			else if (sort === "name-desc") items.sort(function (left, right) { return byName(right, left); });
			else if (sort === "size-desc") items.sort(function (left, right) { return Number(right.size) - Number(left.size) || byName(left, right); });
			else if (sort === "size-asc") items.sort(function (left, right) { return Number(left.size) - Number(right.size) || byName(left, right); });
			else if (sort === "png-first") items.sort(byExtension(false));
			else if (sort === "json-first") items.sort(byExtension(true));
			else items.sort(function (left, right) { return Number(right.modifiedAt) - Number(left.modifiedAt) || byName(left, right); });
			return items;
		}

		function MobileCardImportButton(props) {
			const [catalog, setCatalog] = React.useState(null);
			const [open, setOpen] = React.useState(false);
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState("");
			const [notice, setNotice] = React.useState("");
			const [filter, setFilter] = React.useState("");
			const [sort, setSort] = React.useState(readMobileImportSort);
			const [selecting, setSelecting] = React.useState(false);
			const [selected, setSelected] = React.useState(function () { return new Set(); });
			const [progress, setProgress] = React.useState(null);
			function load() {
				return rpcWithTimeout("listMobileCardImports", {}).then(function (result) { setCatalog(result); return result; }, function () { setCatalog({ available: false, files: [] }); return { available: false, files: [] }; });
			}
			React.useEffect(function () { load(); }, []);
			async function activate() {
				const current = catalog || await load();
				if (current.available) { setSelecting(props.batch === true); setOpen(true); load(); }
				else if (props.inputRef.current) props.inputRef.current.click();
			}
			function close() {
				setOpen(false); setSelecting(false); setSelected(new Set()); setProgress(null); setError(""); setNotice("");
			}
			function toggle(file) {
				setSelected(function (previous) {
					const next = new Set(previous);
					if (next.has(file.id)) next.delete(file.id); else next.add(file.id);
					return next;
				});
			}
			async function importQueue(queue) {
				if (!queue.length) return;
				setBusy(true); setError(""); setNotice("");
				const failures = [], notes = [];
				let last = null;
				for (let index = 0; index < queue.length; index += 1) {
					setProgress({ done: index + 1, total: queue.length });
					try {
						const id = queue[index].id, name = mobileImportNameOf(queue[index]);
						const result = await importTavernPasswordCard(async password => {
							const args = { id, ...(password === undefined ? {} : { password }) };
							const reply = await rpc("importMobileCard", { ...args, preview: true });
							const stage = reply.preview;
							if (!stage) return reply;
							const needsChoice = stage.packs.length || stage.packNotices?.length || stage.scriptPacks?.length;
							const way = needsChoice ? await askTavernCardPackWay(null, stage) : 'update';
							if (!way) {
								await rpc("importMobileCard", { id, discard: true });
								throw Object.assign(new Error((globalThis.__dshTavernT?.("common.598c9bb5") ?? "已取消人物卡导入")), { code: 'TAVERN_CARD_IMPORT_CANCELLED' });
							}
							return rpc("importMobileCard", { ...args, previewed: true, acceptMissingPacks: Boolean(stage.packNotices?.length), acceptScripts: Boolean(stage.scriptPacks?.length), packDecisions: tavernCardPackDecisions(stage.packs, way) });
						}, name);
						if (result.card) {
							last = result.card;
							if (last.status === "partial") notes.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.3b4ea314", { p0: name, p1: last.libraryNotices.join("\n") }) : (name + "：素材未完整导入\n" + last.libraryNotices.join("\n"))));
						} else notes.push(mobileImportPackNote(name, result));
					}
					catch (err) { if (err?.code !== 'TAVERN_CARD_IMPORT_CANCELLED') failures.push(mobileImportNameOf(queue[index]) + "：" + String(err && err.message || err)); }
				}
				setBusy(false); setProgress(null);
				if (notes.length) setNotice(notes.join("\n"));
				if (last) { if (!failures.length && !notes.length) close(); await props.onImported(last); }
				if (failures.length) {
					setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.7ce70f4d", { p0: failures.length, p1: failures.slice(0, 4).join("\n"), p2: failures.length > 4 ? "\n…" : "" }) : (failures.length + " 个文件导入失败：\n" + failures.slice(0, 4).join("\n") + (failures.length > 4 ? "\n…" : ""))));
					await load();
				}
			}
			async function importFile(file) { await importQueue([file]); }
			const h = React.createElement;
			const allFiles = catalog && Array.isArray(catalog.files) ? catalog.files : [];
			const needle = filter.trim().toLowerCase();
			const matched = needle ? allFiles.filter(function (file) { return mobileImportNameOf(file).toLowerCase().indexOf(needle) >= 0; }) : allFiles;
			const files = sortMobileImportFiles(matched, sort);
			const selectedFiles = sortMobileImportFiles(allFiles.filter(function (file) { return selected.has(file.id); }), sort);
			const everyVisibleSelected = files.length > 0 && files.every(function (file) { return selected.has(file.id); });
			function selectAllVisible() {
				const ids = files.map(function (file) { return file.id; });
				const every = everyVisibleSelected;
				setSelected(function (previous) {
					const next = new Set(previous);
					for (const id of ids) { if (every) next.delete(id); else next.add(id); }
					return next;
				});
			}
			function thumbnailOf(file) {
				return h("span", { className: "dsh-tavern-mobile-import-thumb" + (isMobileImportImage(file.name) ? "" : " placeholder"), "aria-hidden": "true" },
					h("span", { className: "dsh-tavern-mobile-import-thumb-fallback" }, mobileImportNameOf(file).replace(/^.*\./, "").toUpperCase()),
					isMobileImportImage(file.name) ? h("img", { src: "/api/dsh-tavern/mobile-card-thumbnail?id=" + encodeURIComponent(file.id), alt: "", loading: "lazy", decoding: "async", onError: function (event) { event.currentTarget.hidden = true; } }) : null);
			}
			function rowOf(file) {
				const picked = selected.has(file.id);
				return h("button", {
					key: file.id,
					className: "dsh-tavern-mobile-import-file" + (picked ? " selected" : ""),
					disabled: busy,
					"aria-pressed": selecting ? picked : undefined,
					onClick: function () { if (selecting) toggle(file); else importFile(file); }
				},
					selecting ? h("span", { className: "dsh-tavern-mobile-import-mark", "aria-hidden": "true" }, "✓") : null,
					thumbnailOf(file),
					h("span", { className: "dsh-tavern-mobile-import-meta" },
						h("b", { title: mobileImportNameOf(file) }, mobileImportNameOf(file)),
						h("span", null, file.directory + " · " + mobileImportSizeText(file.size))));
			}
			function emptyState() {
				if (needle) return h(EmptyState, { query: filter, onClear: function () { setFilter(""); } });
				return catalog && catalog.storageAccessible === false ? h("div", { className: "dsh-tavern-empty" }, (globalThis.__dshTavernT?.("main.8727e23f") ?? "DSHA 无法读取下载目录。请在系统设置中允许 DSHA ‘访问所有文件’，然后点刷新；也可尝试系统文件选择器。")) : h(EmptyState, { text: (globalThis.__dshTavernT?.("main.ccbb6f3d") ?? "下载目录里还没有人物卡或素材包") });
			}
			const countText = (globalThis.__dshTavernT?.("common.497064be") ?? "共 ") + allFiles.length + (globalThis.__dshTavernT?.("main.753bd807") ?? " 个文件")
				+ (needle ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.14c301b9", { p0: files.length }) : ("，匹配 " + files.length + " 个")) : "")
				+ (selected.size ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.e5a46832", { p0: selected.size }) : ("，已选 " + selected.size + " 个")) : "")
				+ (progress ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.db314331", { p0: progress.done, p1: progress.total }) : ("，正在导入 " + progress.done + "/" + progress.total)) : "");
			// activateRef: a caller with its own entry (人物卡库's 「导入」 menu) starts it there and the button is not drawn.
			if (props.activateRef) props.activateRef.current = activate;
			return h(React.Fragment, null,
				props.activateRef ? null : dshCardButton({ variant: "primary", size: "sm", icon: dshCardIcon("download", 14), disabled: props.disabled || busy, onClick: activate }, props.batch ? (globalThis.__dshTavernT?.("main.14b1962e") ?? "批量导入") : (globalThis.__dshTavernT?.("common.0d4948c9") ?? "导入人物卡")),
				open ? h("div", { className: "dsh-tavern-mobile-import", role: "dialog", "aria-modal": "true", "aria-label": (globalThis.__dshTavernT?.("main.d8ad3ae6") ?? "从手机下载目录导入人物卡") }, h("div", { className: "dsh-tavern-mobile-import-shell" }, h("div", { className: "dsh-tavern-mobile-import-panel" },
					h("div", { className: "dsh-tavern-mobile-import-title" }, (globalThis.__dshTavernT?.("main.4a4b088c") ?? "从手机下载目录导入")),
					h("div", { className: "dsh-tavern-question-sub" }, (globalThis.__dshTavernT?.("main.32a8a112") ?? "把人物卡（PNG、JSON、卡包）或素材包 ZIP 放进手机 Download，回到这里点选；大文件也能直接导入。")),
					h("div", { className: "dsh-tavern-mobile-import-count", role: 'status', 'aria-busy': !!progress }, progress ? h(Spinner) : null, countText),
					error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, error) : null,
					notice ? h("div", { className: "dsh-tavern-question-sub dsh-tavern-mobile-import-notice", role: "status" }, notice) : null,
					h("div", { className: "dsh-tavern-mobile-import-tools" },
						h("input", { className: "dsh-tavern-mobile-import-search", type: "search", value: filter, placeholder: (globalThis.__dshTavernT?.("main.ab99db5a") ?? "筛选文件名"), disabled: busy, onChange: function (event) { setFilter(event.target.value); } }),
						h("select", { className: "dsh-tavern-mobile-import-sort", value: sort, disabled: busy, "aria-label": (globalThis.__dshTavernT?.("main.3bf3689a") ?? "排序方式"), onChange: function (event) { const value = event.target.value; setSort(value); saveMobileImportSort(value); } },
							MOBILE_IMPORT_SORTS.map(function (option) { return h("option", { key: option.id, value: option.id }, option.label); }))),
					selecting ? h("div", { className: "dsh-tavern-mobile-import-selection" },
						h("span", { className: "dsh-tavern-mobile-import-selection-copy" }, selected.size ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.3b19a9ae", { p0: selected.size }) : ("已选 " + selected.size + " 个（可跨筛选累计）")) : (globalThis.__dshTavernT?.("main.1c99e64a") ?? "点条目勾选，可跨筛选累计")),
						h("button", { className: "dsh-tavern-btn", disabled: busy || !files.length, onClick: selectAllVisible }, everyVisibleSelected ? (globalThis.__dshTavernT?.("common.78fe5b03") ?? "取消全选") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.8a4ef8c6", { p0: files.length }) : ("全选 " + files.length + " 项"))),
						h("button", { className: "dsh-tavern-btn", disabled: busy || !selected.size, onClick: function () { setSelected(new Set()); } }, (globalThis.__dshTavernT?.("main.a6d3de0e") ?? "清空选择")),
						h("button", { className: "dsh-tavern-btn primary dsh-tavern-mobile-import-selection-primary", disabled: busy || !selectedFiles.length, onClick: function () { importQueue(selectedFiles); } }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.e49bcd35", { p0: selectedFiles.length }) : ("导入选中 " + selectedFiles.length + " 个")))
					) : null,
					h("div", { className: "dsh-tavern-mobile-import-list" }, files.length ? files.map(rowOf) : emptyState()),
					h("div", { className: "dsh-tavern-library-head-actions dsh-tavern-mobile-import-actions" },
						h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: load }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")),
						h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { close(); if (props.inputRef.current) props.inputRef.current.click(); } }, (globalThis.__dshTavernT?.("main.ca2de87f") ?? "使用系统文件选择器")),
						h("button", { className: "dsh-tavern-btn", disabled: busy || !allFiles.length, onClick: function () { setSelecting(!selecting); } }, selecting ? (globalThis.__dshTavernT?.("common.c194fdd6") ?? "退出多选") : (globalThis.__dshTavernT?.("common.83c68005") ?? "多选")),
						h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: close }, (globalThis.__dshTavernT?.("common.6c14bd7f") ?? "关闭")))
				))) : null
			);
		}

		// @include modules/runtime-generation-monitor.js
		// @include modules/plugin-loading-watchdog.js

		function reloadTavernClient() {
			const script = Array.from(document.scripts || []).find(function (item) {
				return String(item && item.src || "").includes("/plugins/dsh-tavern-plugin/client.js");
			});
			const warm = script && script.src
				? fetch(script.src, { cache: "reload" }).catch(function () {})
				: Promise.resolve();
			return warm.then(function () { window.location.reload(); });
		}

		const tavernRuntimeGenerationMonitor = createTavernRuntimeGenerationMonitor({
			load: function () {
				return fetch("/api/dsh-tavern/runtime-generation", { cache: "no-store" }).then(readTavernJsonResponse);
			},
			refresh: reloadTavernClient
		});

		async function readTavernJsonResponse(response, onBody) {
			function failure(message, retryable) {
				const error = new Error(message);
				error.status = response.status;
				error.retryable = retryable;
				return error;
			}
			if (response.status === 401) throw failure((globalThis.__dshTavernT?.("main.aed42e7e") ?? "连接认证已失效，请通过服务启动时提供的地址重新打开页面"), false);
			if (response.status === 403) throw failure((globalThis.__dshTavernT?.("main.f4bce2f8") ?? "请求被拒绝，请检查访问地址和权限"), false);
			if (!response.ok) throw failure((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.d8882b67", { p0: response.status }) : ("服务请求失败（HTTP " + response.status + "），请稍后重试")), [404, 408, 429, 502, 503, 504].includes(response.status));
			const body = await response.text();
            if (onBody) onBody(body);
			if (!body.trim()) throw failure((globalThis.__dshTavernT?.("main.8baf8516") ?? "服务返回空响应，可能仍在启动或重启，请稍后重试"), true);
			try { return JSON.parse(body); }
			catch (_error) { throw failure((globalThis.__dshTavernT?.("common.a8ec907d") ?? "服务返回非 JSON 或不完整的响应，请稍后重试"), true); }
		}

        // Bounded, metadata-only startup trace, persisted by the read-only scenario collector.
        const roundLoadRows = [], roundLoadCounts = new Map();
        const roundLoadTrace = window.__dshRoundLoadTrace = {
            mark(phase, detail = {}) {
                if (roundLoadRows.length < 200) roundLoadRows.push({phase, at:Date.now(), pageMs:typeof performance === 'undefined' ? null : Math.round(performance.now()), ...detail});
            },
            read: () => roundLoadRows.slice()
        };
        roundLoadTrace.mark('client.module', {navigationAt:typeof performance === 'undefined' ? null : Math.round(performance.timeOrigin)});
		// @include opening-performance.js
		const pagePerformance = { observedMs: 0, longTaskCount: 0, longTaskTotalMs: 0, longTaskMaxMs: 0, slowRpcCount: 0, slowRpcMaxMs: 0, longTaskSupported: false };
		const pagePerformanceStarted = Date.now();
		let performanceReportAt = 0;
		let performanceActiveRequests = 0;
		const performanceRequests = [];
		if (typeof window !== "undefined" && typeof PerformanceObserver !== "undefined") {
			try {
				if (window.__dshTavernPerformanceObserver) window.__dshTavernPerformanceObserver.disconnect();
				if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
					const observer = new PerformanceObserver(function (list) {
						for (const entry of list.getEntries()) {
							if (entry.duration < 100) continue;
							pagePerformance.longTaskCount++;
							pagePerformance.longTaskTotalMs += Math.round(entry.duration);
							pagePerformance.longTaskMaxMs = Math.max(pagePerformance.longTaskMaxMs, Math.round(entry.duration));
						}
					});
					observer.observe({ type: "longtask" });
					window.__dshTavernPerformanceObserver = observer;
					pagePerformance.longTaskSupported = true;
				}
			} catch (_) {}
		}

		// @include-domain indexed-array.js
		// @include-domain ordered-numeric-index.js
		// @include modules/session-view-sync.js
		// @include modules/session-compat.js
		const beginSessionViewRead = createSessionViewReader();

        // @include rpc-transport.cjs
        const presentationRequest = createPresentationQueue();
        let tavernWsRpc = null;
        const TTS_ENABLED_FEED_KEY = Symbol.for("dsh.tts.enabledFeed");
        function createTtsEnabledFeedBridge() {
            const subscribers = new Set();
            let wsClient = null;
            let stopSub = null;
            let latestEnabled;
            let unavailable = false;
            let fallbackMode = false;
            function syncSubscription() {
                if (!wsClient || typeof wsClient.subscribe !== "function" || subscribers.size === 0) {
                    if (stopSub) { stopSub(); stopSub = null; }
                    return;
                }
                if (stopSub) return;
                stopSub = wsClient.subscribe("tts-enabled", {
                    onEvent(data) {
                        fallbackMode = false;
                        unavailable = false;
                        latestEnabled = Boolean(data && data.enabled);
                        for (const sub of Array.from(subscribers)) {
                            try { if (typeof sub.onEnabled === "function") sub.onEnabled(latestEnabled); } catch (_) {}
                        }
                    },
                    onUnavailable() {
                        unavailable = true;
                        latestEnabled = false;
                        for (const sub of Array.from(subscribers)) {
                            try { if (typeof sub.onClosed === "function") sub.onClosed(); } catch (_) {}
                        }
                    },
                    onFallback() {
                        fallbackMode = true;
                        for (const sub of Array.from(subscribers)) {
                            try { if (typeof sub.onFallback === "function") sub.onFallback(); } catch (_) {}
                        }
                    },
                    onReconnected() {
                        fallbackMode = false;
                        for (const sub of Array.from(subscribers)) {
                            try { if (typeof sub.onReconnected === "function") sub.onReconnected(); } catch (_) {}
                        }
                    }
                });
            }
            return {
                attach(nextClient) {
                    if (wsClient === nextClient) return;
                    if (stopSub) { stopSub(); stopSub = null; }
                    wsClient = nextClient || null;
                    syncSubscription();
                },
                detach(prevClient) {
                    if (prevClient && wsClient !== prevClient) return;
                    if (stopSub) { stopSub(); stopSub = null; }
                    wsClient = null;
                },
                subscribe(handlers) {
                    const entry = typeof handlers === "function" ? { onEnabled: handlers } : (handlers || {});
                    subscribers.add(entry);
                    syncSubscription();
                    if (fallbackMode && typeof entry.onFallback === "function") {
                        try { entry.onFallback(); } catch (_) {}
                    } else if (latestEnabled !== undefined && !unavailable && typeof entry.onEnabled === "function") {
                        Promise.resolve().then(function () {
                            if (subscribers.has(entry) && latestEnabled !== undefined && !unavailable) {
                                try { entry.onEnabled(latestEnabled); } catch (_) {}
                            }
                        });
                    }
                    return function unsubscribe() {
                        if (!subscribers.delete(entry)) return;
                        if (subscribers.size === 0) syncSubscription();
                    };
                }
            };
        }
        const ttsEnabledFeedBridge = (typeof window !== "undefined" && !window.__dshTavernHeadless && window.location?.hostname !== "clip-export.invalid")
            ? createTtsEnabledFeedBridge() : null;
        if (ttsEnabledFeedBridge && typeof window !== "undefined") {
            window[TTS_ENABLED_FEED_KEY] = ttsEnabledFeedBridge;
        }
        function openTavernWsSocket(connectionService) {
            if (connectionService && typeof connectionService.openWebSocket === "function") {
                return connectionService.openWebSocket(TAVERN_WS_RPC_PATH);
            }
            if (typeof window === "undefined" || typeof window.WebSocket !== "function") return null;
            const base = (typeof document !== "undefined" && document.baseURI) || (window.location && window.location.href) || "";
            if (!/^https?:/i.test(base)) return null;
            const url = new URL(TAVERN_WS_RPC_PATH, base);
            url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
            return new window.WebSocket(url.href);
        }
        // The isolated clip export page answers every request from its frozen export snapshot (clipReplayCore below).
        let clipExportTransport = null;
		// A save whose session log cannot be upgraded may not open at all, so this works from the
		// conversation menu too: the structure goes to the developer, the story text stays home.
		async function downloadSessionDiagnostics(args, sessionId) {
			const result = await rpc("exportSessionDiagnostics", args, sessionId);
			downloadTavernBlob(new Blob([result.text], { type: "application/json;charset=utf-8" }), result.filename);
		}

		function rpc(method, args, sessionId, requestOptions) {
            if (clipExportTransport) return clipExportTransport(method, {...args,sessionId:sessionId || args?.sessionId});
			// While DSH restarts (after an update) it accepts requests a moment before Tavern's
			// routes and auth are mounted: they answer 404/401/5xx without running the handler.
			// Wait that window out instead of reporting it; a lasting failure still surfaces.
			const RESTART_STATUSES = [401, 404, 502, 503, 504];
			async function fetchThroughRestart(url, request) {
				const deadline = Date.now() + 8000;
				for (let delay = 250; ; delay = Math.min(delay * 2, 2000)) {
					const response = await fetch(url, request);
					if (requestOptions?.singleAttempt || !RESTART_STATUSES.includes(response.status) || Date.now() + delay > deadline || request.signal?.aborted) return response;
					await new Promise(function (resolve) { window.setTimeout(resolve, delay); });
				}
			}
			const runtimeControl = ["claimTavernScriptWork", "startTavernScriptWork", "getTavernScriptWorkState", "heartbeatTavernScriptRuntime", "completeTavernHelperEvent", "releaseTavernHelperRuntime"].includes(method);
            // Only small/light reads ride the mux: getStageDirection without readOnly may run and save the director,
            // and getStoryTranscript carries MB-scale story windows whose double-JSON frame stalls the 2s mux heartbeat.
            const multiplexedRead = ['syncSession', 'pluginTurnState', 'pluginState', 'getStageModHistory', 'getDialogueBubbles'].includes(method) || method === 'getStageDirection' && args?.readOnly === true;
			const controlChannel = (runtimeControl || multiplexedRead) && typeof tavernSessionSignals !== "undefined" && typeof tavernSessionSignals.control === "function" ? tavernSessionSignals : null;
			const started = Date.now();
            const clockStart = performance.now();
            const roundKey = method + ':' + (sessionId || args?.sessionId || '');
            const roundTrace = ['getSession','getStageDirection','getDialogueBubbles','getAssetPackPresentation','getStageMusicTracks','getStageBackgrounds'].includes(method)
                && roundLoadCounts.size < 64 && (roundLoadCounts.get(roundKey) || 0) < 3;
            if (roundTrace) {
                roundLoadCounts.set(roundKey, (roundLoadCounts.get(roundKey) || 0) + 1);
                const previewChannel = controlChannel
                    ? 'mux'
                    : (typeof tavernWsRpc !== "undefined" && tavernWsRpc && typeof tavernWsRpc.canCarry === "function" && tavernWsRpc.canCarry(method, 0, requestOptions) ? 'ws' : 'http');
                roundLoadTrace.mark('rpc.begin', {method, sessionId:sessionId || args?.sessionId, channel:previewChannel});
            }
            const traced = ["getSession", "syncSession", "getCardOpenings", "initializeOpeningTemplate", "preparePlayStart", "startChat"].includes(method);
            const trace = traced ? { id: window.crypto?.randomUUID?.() || "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const n = Math.floor(Math.random() * 16); return (c === "x" ? n : (n & 3) | 8).toString(16); }), method, sentAt: started, active: ++performanceActiveRequests } : null;
            const payload = Object.assign({}, args || {});
			if (!runtimeControl && window.crypto?.getRandomValues) {
				const pageKey = Symbol.for("dsh-tavern.session-patch-page");
				if (!window[pageKey]) {
					const bytes = window.crypto.getRandomValues(new Uint8Array(16));
					window[pageKey] = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
				}
				payload._sessionPatchPage = window[pageKey];
			}
			if (!runtimeControl && (started - performanceReportAt >= 60000 || /diagnostic|export/i.test(method))) {
				pagePerformance.observedMs = started - pagePerformanceStarted;
				// Android 壳体注入的原生桥：有就带一份点查快照（帧率/内存/电量/温控），没有则整段省略。
				const nativeAppSnapshot = (function () {
					try {
						if (typeof window !== "undefined" && window.DshTavernNative && typeof window.DshTavernNative.getPerformanceSnapshot === "function") {
							const snapshot = JSON.parse(window.DshTavernNative.getPerformanceSnapshot());
							if (snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) && Object.keys(snapshot).length) return snapshot;
						}
					} catch (_error) {}
					return null;
				})();
				payload._performance = Object.assign({}, pagePerformance, {
					requests: performanceRequests.slice(),
					openingRequests: typeof openingPerformance !== "undefined" ? openingPerformance.requests() : [],
					openings: typeof openingPerformance !== "undefined" ? openingPerformance.read() : [],
					...(nativeAppSnapshot ? { nativeApp: nativeAppSnapshot } : {}),
					...(typeof tavernWsRpc !== "undefined" && tavernWsRpc && typeof tavernWsRpc.stats === "function" ? { wsRpc: tavernWsRpc.stats() } : {})
				});
				performanceReportAt = started;
			}
			if (trace) payload._traceId = trace.id;
			if (sessionId) payload.sessionId = sessionId;
			const viewRead = method === "getSession" ? beginSessionViewRead(payload.sessionId) : null;
			if (viewRead) { payload.viewSync = 1; payload.resourceSync = 1; payload.helperWorldbookSync = 1; payload.openingWindow = 1; if (historyFromSessions.has(payload.sessionId)) payload.historyFrom = historyFromSessions.get(payload.sessionId); payload.viewCursor = viewRead.cursor; if (viewRead.receiptSync) payload.receiptSync = 1; }
			if (method === "getStoryTranscript") { payload.resourceSync = 1; payload.helperWorldbookSync = 1; }
			if (method === "getTavernHelperContext" && !payload.eventId && !payload.fullView) payload.openingWindow = 1;
			const requestBody = JSON.stringify(payload);
			if (trace) {
				try { trace.requestBytes = typeof TextEncoder === "function" ? new TextEncoder().encode(requestBody).length : requestBody.length; }
				catch (_error) { trace.requestBytes = requestBody.length; }
			}
			const request = {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: requestBody,
                priority: rpcFetchPriority(method)
			};
			if (requestOptions && requestOptions.signal) request.signal = requestOptions.signal;
			// Release ownership even when a cancelled carrier never settles.
			const releaseViewRead = viewRead ? () => viewRead.release() : null;
			if (releaseViewRead && request.signal) {
				if (request.signal.aborted) releaseViewRead();
				else request.signal.addEventListener("abort", releaseViewRead, { once: true });
			}
			if (requestOptions && requestOptions.keepalive === true) request.keepalive = true;

            const httpRead = () => {
                if (roundTrace) roundLoadTrace.mark('rpc.dispatch', {method, sessionId:payload.sessionId, priority:request.priority});
                return fetchThroughRestart("/api/dsh-tavern/" + method, request).then(async function (response) {
                if (trace) trace.headersMs = Math.round(performance.now() - clockStart);
                const result = await readTavernJsonResponse(response, trace ? body => { trace.bodyChars = body.length; } : undefined);
                if (trace) {
					trace.parsedMs = Math.round(performance.now() - clockStart);
					try {
						const header = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-length") : null;
						if (header) trace.responseBytes = Number(header);
						// bodyChars measures the decoded body without serializing the large result again.
					} catch (_error) {}
				}
                return result;
                });
            };
            // The authenticated Remote mux carries small control reads; Tavern's own /api/dsh-tavern/ws
            // channel multiplexes general JSON RPCs with relaxed keepalive outside the 6-socket HTTP/1.1 pool.
            // Projections mint origin-bound media leases, so retain their HTTP authority checks.
            const wsChannel = !controlChannel
                && typeof tavernWsRpc !== "undefined"
                && tavernWsRpc
                && typeof tavernWsRpc.canCarry === "function"
                && tavernWsRpc.canCarry(method, requestBody.length, requestOptions)
                ? tavernWsRpc : null;
            const httpFallback = () => ['getAssetPackPresentation', 'getStagePhonePresentation'].includes(method)
                ? presentationRequest(httpRead, request.signal) : httpRead();
            const responsePromise = controlChannel
                ? Promise.resolve().then(() => controlChannel.control(method, JSON.parse(requestBody), requestOptions && requestOptions.signal))
                : wsChannel
                    ? wsChannel.call(method, requestBody, {
                        signal: request.signal,
                        fallback: httpFallback,
                        onBody: trace ? function (body) {
                            trace.transport = "ws";
                            trace.headersMs = Math.round(performance.now() - clockStart);
                            trace.bodyChars = body.length;
                        } : undefined,
                        onParsed: trace ? function () {
                            trace.parsedMs = Math.round(performance.now() - clockStart);
                        } : undefined
                    })
                    : httpFallback();
			function checkCancelled() {
				if (request.signal && request.signal.aborted) {
					if (typeof request.signal.throwIfAborted === "function") request.signal.throwIfAborted();
					const error = new Error((globalThis.__dshTavernT?.("common.919e68b8") ?? "会话读取已取消"));
					error.name = "AbortError";
					throw error;
				}
			}
			return responsePromise.then(function (result) {
				checkCancelled();
				result = viewRead && viewRead.current() || result;
				tavernRuntimeGenerationMonitor.observe(result && result.runtimeGeneration);
				if (!result || !result.ok) {
					const detail = result?.error && typeof result.error === "object" ? result.error : null;
					const error = new Error(detail?.message || result?.error || (globalThis.__dshTavernT?.("main.09e424b5") ?? "操作失败"));
					if (detail) { error.code = detail.code; error.retryable = detail.retryable === true; error.mayHaveCharged = detail.mayHaveCharged === true; }
					if (typeof result?.errorCode === "string" && result.errorCode) error.code = result.errorCode;
					if (typeof result?.errorPath === "string" && result.errorPath) error.path = result.errorPath;
					// the cycle ids / conflicting mods the player message names (UI-CONTRACT.md 错误).
					if (result?.errorDetails) error.details = result.errorDetails;
					if (result?.failure) error.failure = result.failure;
					throw error;
				}
                if (method === 'regenBody') tavernPlayEvents.emit('regenerate', payload.sessionId);
				const accepted = viewRead ? viewRead.accept(result) : result;
				if (viewRead) rememberHistoryWindow(payload.sessionId, accepted.view);
                return accepted.view && accepted.view.historyWindow ? {...accepted,view:expandTavernOpeningWindow(accepted.view)} : accepted;
			}).catch(function (error) {
				checkCancelled();
				const newer = viewRead && viewRead.current();
				if (newer) return newer.view && newer.view.historyWindow ? {...newer,view:expandTavernOpeningWindow(newer.view)} : newer;
                if (trace) trace.failed = true;
				throw error;
			}).finally(function () {
				if (viewRead) viewRead.release();
				if (releaseViewRead && request.signal) request.signal.removeEventListener("abort", releaseViewRead);
				const elapsed = Date.now() - started;
                if (roundTrace) roundLoadTrace.mark('rpc.end', {method, sessionId:sessionId || args?.sessionId, durationMs:Math.round(performance.now() - clockStart)});
                if (trace) {
                    performanceActiveRequests--;
                    trace.durationMs = Math.round(performance.now() - clockStart);
                    performanceRequests.push(trace);
                    if (!["getSession", "syncSession"].includes(method) && typeof openingPerformance !== "undefined") openingPerformance.recordRequest(trace);
                    if (performanceRequests.length > 60) performanceRequests.shift();
                }
                if (elapsed >= 1000) { pagePerformance.slowRpcCount++; pagePerformance.slowRpcMaxMs = Math.max(pagePerformance.slowRpcMaxMs, elapsed); }
			});
		}

		function rpcWithTimeout(method, args, sessionId) {
			const controller = new AbortController();
			const timer = window.setTimeout(function () { controller.abort(); }, 15000);
			return rpc(method, args, sessionId, { signal: controller.signal }).catch(function (error) {
				if (controller.signal.aborted) throw new Error((globalThis.__dshTavernT?.("main.9ac7fd86") ?? "读取超时，请重新读取"));
				throw error;
			}).finally(function () { window.clearTimeout(timer); });
		}

		function worldBookCatalogDiagnostic(result) {
			const diagnostics = result && Array.isArray(result.diagnostics) ? result.diagnostics : [];
			if (!diagnostics.length) return "";
			return (globalThis.__dshTavernT?.("main.04c7018c") ?? "已跳过 ") + diagnostics.length + (globalThis.__dshTavernT?.("main.f3e24d58") ?? " 个损坏资源：\n") + diagnostics.map(function (item) { return String(item.path || (globalThis.__dshTavernT?.("main.099d8850") ?? "未知资源")) + "：" + String(item.message || (globalThis.__dshTavernT?.("main.0bc1dc2c") ?? "无法读取")); }).join("\n");
		}

		// Where a world book comes from, as the sidebar, the card library and the world book library all say it: a card's own
		// book names its card (本卡自带 on that card's page); a standalone book names the cards bound to it (the catalog's
		// boundCards; on a card's page that card is implied), and says nothing when no card uses it.
		function worldBookSourceLabel(item, currentCardPath) {
			if (item.kind === "card") {
				if (currentCardPath && item.cardPath === currentCardPath) return (globalThis.__dshTavernT?.("common.0120d1e8") ?? "本卡自带");
				const owner = item.cardName || item.cardPath;
				return (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.d1edc1c8", { p0: owner }) : ("内置于 " + owner));
			}
			const linked = (item.boundCards || []).filter(function (card) { return card.path !== currentCardPath; });
			if (!linked.length) return "";
			const first = linked[0].name || linked[0].path;
			if (linked.length === 1) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.849902e9", { p0: first }) : ("关联：" + first));
			return (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.cfce53eb", { p0: first, p1: linked.length }) : ("关联：" + first + " 等 " + linked.length + " 张"));
		}

		function notifyTavernDataChanged(kinds, source) {
			const changedKinds = Array.isArray(kinds) ? kinds.filter(Boolean) : [];
			window.dispatchEvent(new CustomEvent("dsh-tavern-data-changed", { detail: { kinds: changedKinds, source: String(source || "") } }));
		}

		function tavernDataChangeAffects(event, kinds, owner) {
			const detail = event && event.detail && typeof event.detail === "object" ? event.detail : null;
			if (!detail || !Array.isArray(detail.kinds) || detail.kinds.length === 0) return true;
			if (owner && detail.source === owner) return false;
			const expected = Array.isArray(kinds) ? kinds : [];
			return detail.kinds.indexOf("*") >= 0 || expected.some(function (kind) { return detail.kinds.indexOf(kind) >= 0; });
		}

		// @include modules/library-refresh.js

        const tavernSidebarOpens = new Map();
        function openTavernSidebarTab(ctx, seed, scope) {
            if (typeof mobileRoute === "function" && mobileRoute(seed.type, seed.meta, scope.sessionId)) return Promise.resolve(true);
            const key = JSON.stringify([scope.sessionId, seed]);
            if (tavernSidebarOpens.has(key)) return tavernSidebarOpens.get(key);
            const operation = (async function () {
                const deadline = Date.now() + 10000;
                for (;;) {
                    try { ctx.betterSidebar.openTab(seed, scope); return true; }
                    catch (error) {
                        // The session list can restore before DSH mounts its native
                        // sidebar seat. Retry this specific readiness error only.
                        if (!/sidebarRight: no session surface is mounted/.test(String(error.message || error)) || Date.now() >= deadline) throw error;
                        await new Promise(resolve => window.setTimeout(resolve, 100));
                        // 0.2.0 没有顶层 current，主会话只在 byId 行上以 mainView retain
                        // 表示；0.1.5 才用快照的 current。会话已切换则这次重试打开的 tab
                        // 不再属于它。
                        const snapshotNow = ctx.sessions.list.getSnapshot();
                        const main = Object.values(snapshotNow.byId || {}).find(function (row) { return row && row.retainedBy && (row.retainedBy.mainView ?? 0) > 0; });
                        if (main ? main.id !== scope.sessionId : snapshotNow.current !== scope.sessionId) return false;
                    }
                }
            })().catch(error => { tavernErrorHub.report((globalThis.__dshTavernT?.("main.795a5f51") ?? "打开酒馆侧栏"), error); return false; }).finally(() => tavernSidebarOpens.delete(key));
            tavernSidebarOpens.set(key, operation);
            return operation;
        }

		function openPlayChatDebugWorkspace(sourceSessionId, turn) {
			return new Promise(function (resolve, reject) {
				let settled = false;
				const timer = window.setTimeout(function () {
					if (settled) return;
					settled = true;
					reject(new Error((globalThis.__dshTavernT?.("main.c5b711f0") ?? "卡片工作台没有响应，请重试")));
				}, 15000);
				function finish(callback, value) {
					if (settled) return;
					settled = true;
					window.clearTimeout(timer);
					callback(value);
				}
				window.dispatchEvent(new CustomEvent("dsh-tavern-debug-play-chat", { detail: {
					sourceSessionId: sourceSessionId,
					turn: Number(turn),
					resolve: function (value) { finish(resolve, value); },
					reject: function (error) { finish(reject, error); }
				} }));
			});
		}

		// @include modules/session-refresh-controller.js
		// @include modules/live-tavern-view.js

		function isMissingTavernCardError(value) {
			return /^人物卡不存在:\s*/.test(String(value && value.message || value || ""));
		}

        // @include helper-history.js
        // @include helper-resources.js
        // @include helper-model.js

        function expandTavernOpeningWindow(view) {
            const range=view && view.historyWindow, helper=view && view.tavernHelper;
            if (!range || !helper || !Array.isArray(helper.messages)) return view;
            const messages=Array.from({length:range.messageCount},function (_,message_id) { return {message_id:message_id,stub:true}; });
            for (const row of helper.messages) messages[row.message_id]=row;
            return {...view,tavernHelper:{...helper,messages:messages}};
        }

		function applyTavernHelperMessageHydration(view, payload) {
			if (!view || !view.tavernHelper || !Array.isArray(view.tavernHelper.messages) || !payload || !Array.isArray(payload.messages)) return view;
			const messages = view.tavernHelper.messages.slice();
			for (const message of payload.messages) {
				const index = Number(message && message.message_id);
				if (!Number.isSafeInteger(index) || index < 0 || index >= messages.length) continue;
				messages[index] = message;
			}
			const nextHelper = Object.assign({}, view.tavernHelper, { messages: messages });
			delete nextHelper.messagesPending;
			return Object.assign({}, view, { tavernHelper: nextHelper });
		}

		async function hydrateLiveTavernHelperMessages(sessionId, view, request) {
            // First paint is independent of compatibility/history preparation.
            // A window must not be promoted to a complete view by filling only
            // Helper rows: historical display projections need their full read.
            if (view && view.historyWindow) return (await rpc("getSession", {fullView:true}, sessionId, request)).view;
			const pending = view && view.tavernHelper && view.tavernHelper.messagesPending;
			if (!pending) return view;
			const payload = await rpc("hydrateTavernHelperMessages", {
                chatId: view.tavernHelper.chatId,
                revision: view.tavernHelper.stateRevision,
				from: pending.from,
				to: pending.to
			}, sessionId, request);
			return applyTavernHelperMessageHydration(view, payload);
		}

		const liveTavernView = createLiveTavernViewModule({
			deduplicateViews: true,
			deferUntilVisible: !window.__dshTavernHeadless,
			loadTimeoutMs: 10000,
			cacheRetentionMs: 10 * 60 * 1000,
			timeoutRetryDelayMs: 5000,
			load: function (sessionId, request) { return rpc("getSession", {}, sessionId, request); },
			hydrateHelperMessages: hydrateLiveTavernHelperMessages,
			shouldPoll: function (view) { return !!(view && view.activity && view.activity.busy); },
			pollWhileBusy: false,
			isTerminalError: isMissingTavernCardError
		});
		// Side panels read the session view too. Started together with the conversation's own
		// first read they had no delta cursor yet, so each downloaded the whole view (a few MB
		// for heavy cards). Waiting for the conversation's view makes theirs a delta read.
		function readSessionViewAfterLive(sessionId) {
			const ready = function (state) { return state.phase === "ready" || state.phase === "unavailable" || state.phase === "retrying"; };
			const wait = ready(liveTavernView.getSnapshot(sessionId)) ? Promise.resolve() : new Promise(function (resolve) {
				let stop = null, done = false;
				const timer = window.setTimeout(finish, 10000);
				function finish() { if (done) return; done = true; window.clearTimeout(timer); if (stop) stop(); resolve(); }
				stop = liveTavernView.subscribe(sessionId, function (state) { if (ready(state)) finish(); });
				if (done) stop();
			});
			return wait.then(function () { return rpc("getSession", { sessionId: sessionId }, sessionId); });
		}
		function coordinationView(result, sessionId) {
			const sync = result && result.sync ? result.sync : (result || {});
			const tasks = sync.tasks && typeof sync.tasks === "object" ? sync.tasks : {};
			const background = tasks.background || null;
			return {
				runtimeGeneration: String(sync.runtimeGeneration || ""),
				liveSession: sync.liveSession === true,
				requestMode: sync.requestMode === "sillytavern" ? "sillytavern" : "dsh",
				cardPath: String(sync.cardPath || ""),
				cardName: String(sync.cardName || ""),
				activity: background ? { ...sync.activity, phase: background.status === "queued" ? "pending" : (background.status === "succeeded" ? "idle" : background.status), busy: background.busy === true, role: background.kind, operationId: background.operationId, updatedAt: background.updatedAt } : (sync.activity || null),
				task: tasks.candidate || sync.task || null,
				tasks: tasks,
				mailboxVersion: Number(sync.mailboxVersion) || 0,
				projectionRevision: Number(sync.projectionRevision) || 0,
				storageRevision: Number(sync.storageRevision) || 0
			};
		}

		let tavernSessionSignals;

		// @include modules/tavern-coordination.js

		const coordinatedCards = new Map();
		const tavernCoordination = createTavernCoordinationEventModule({
			onView: function (sessionId, view) {
				liveTavernView.invalidate(sessionId);
				const cardPath = String(view && view.cardPath || "");
				const previous = coordinatedCards.get(sessionId);
				const revision = view?.projectionRevision;
				coordinatedCards.set(sessionId, { cardPath, revision });
				if (previous && cardPath && (previous.cardPath !== cardPath || previous.revision !== revision)) {
					notifyTavernDataChanged(["cards", "worldbooks", "sessions"], "coordination");
				}
			},
			connect: function (sessionId, handlers) {
				return createTavernCoordinationConnection({
					load: request => rpc("syncSession", { kind: "candidate" }, sessionId, request),
					subscribe: (message, error, connected) => tavernSessionSignals.subscribe(sessionId, "tavern-state", message, error, connected),
					view: result => coordinationView(result, sessionId),
					handlers
				});
			}
		});

		function describeTavernActivity(value) {
			const activity = value && typeof value === "object" ? value : {};
			const role = String(activity.role || "");
			// Next-turn preparation (worldbook prefilter, style reference) yields to any other task, so it never blocks the player.
			const busy = activity.busy === true && role !== "worldbook-filter" && role !== "style-reference";
			let label = (globalThis.__dshTavernT?.("common.255b4811") ?? "生成候选项");
			let blockReason = "";
			if (busy && role === "candidate") { label = (globalThis.__dshTavernT?.("common.3a98deb0") ?? "生成中…"); blockReason = (globalThis.__dshTavernT?.("main.2590f1a6") ?? "正在生成候选项，请稍候…"); }
			else if (busy) { label = (globalThis.__dshTavernT?.("common.a9df036b") ?? "后台结算中…"); blockReason = (globalThis.__dshTavernT?.("main.2d246344") ?? "后台结算中，请稍候…"); }
			return { phase: String(activity.phase || "idle"), busy: busy, role: role, label: label, blockReason: blockReason };
		}


		function useLiveTavernView(sessionId, revision, paths, subscribeOptions) {
            const dependencyKey = JSON.stringify(paths);
            const deferLoad = subscribeOptions && subscribeOptions.deferLoad === true;
			const subscribe = React.useCallback(function (notify) { return liveTavernView.subscribe(sessionId, notify, paths, { deferLoad: deferLoad }); }, [sessionId, dependencyKey, deferLoad]);
			const snapshot = React.useCallback(function () { return liveTavernView.getSnapshot(sessionId); }, [sessionId]);
			const state = React.useSyncExternalStore(subscribe, snapshot, snapshot);
			const previous = React.useRef({ sessionId: sessionId, revision: revision });
			React.useEffect(function () {
				const last = previous.current;
				previous.current = { sessionId: sessionId, revision: revision };
				if (last.sessionId === sessionId && last.revision !== revision) liveTavernView.invalidate(sessionId);
			}, [sessionId, revision]);
			return state;
		}

        // Scrolling into older floors extends the session's history window by one
        // page; later view syncs keep that range instead of a complete history.
        const TAVERN_HISTORY_PAGE = 120;
        const historyFromSessions = new Map();
        const historyLoads = new Map();
        // The first window's start stays: later syncs keep every floor already on the page and
        // only append new rounds. A window that slid forward with each reply dropped floors the
        // page still showed, which then asked for older history again and again, down to the
        // first floor, turning every later view into the complete history.
        function rememberHistoryWindow(sessionId, view) {
            const from = view && view.historyWindow && view.historyWindow.from;
            if (sessionId && Number.isSafeInteger(from) && from > 0 && !historyFromSessions.has(sessionId)) historyFromSessions.set(sessionId, from);
        }
        // Older floors load because the player scrolls up to them, not because a layout change
        // brought one into view on its own.
        let lastScrollIntentAt = 0;
        const scrollIntentWaiters = new Set();
        const scrollKeys = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"]);
        // Hosts without a page (tests loading the bundle in a bare context) have no events.
        if (typeof window !== "undefined" && typeof window.addEventListener === "function") for (const type of ["wheel", "touchmove", "keydown", "pointerdown"]) window.addEventListener(type, function (event) {
            // Typing in the composer is not scrolling.
            if (type === "keydown" && (!scrollKeys.has(event.key) || event.target && event.target.closest && event.target.closest("input, textarea, [contenteditable]:not([contenteditable=\"false\"])"))) return;
            lastScrollIntentAt = Date.now();
            for (const waiter of [...scrollIntentWaiters]) waiter();
        }, { capture: true, passive: true });
        function whenScrolledByPlayer(callback) {
            if (Date.now() - lastScrollIntentAt < 3000) { callback(); return function () {}; }
            const waiter = function () { scrollIntentWaiters.delete(waiter); callback(); };
            scrollIntentWaiters.add(waiter);
            return function () { scrollIntentWaiters.delete(waiter); };
        }
        function requestOlderHistory(sessionId, windowFrom) {
            if(historyLoads.has(sessionId))return historyLoads.get(sessionId);
            const current=historyFromSessions.get(sessionId);
            historyFromSessions.set(sessionId,Math.max(0,Math.min(current ?? windowFrom,windowFrom)-TAVERN_HISTORY_PAGE));
            const task=rpc("getSession",{},sessionId).then(result=>liveTavernView.setView(sessionId,result.view)).finally(()=>historyLoads.delete(sessionId));
            historyLoads.set(sessionId,task);
            return task;
        }

		function useScopedLiveTavernView(sessionId, revision, paths) {
			const key = JSON.stringify(paths);
			const selection = React.useMemo(function () { return liveTavernView.select(sessionId, paths); }, [sessionId, key]);
			const state = React.useSyncExternalStore(selection.subscribe, selection.getSnapshot, selection.getSnapshot);
			const previous = React.useRef({ sessionId: sessionId, revision: revision });
			React.useEffect(function () {
				const last = previous.current;
				previous.current = { sessionId: sessionId, revision: revision };
				if (last.sessionId === sessionId && last.revision !== revision) liveTavernView.invalidate(sessionId);
			}, [sessionId, revision]);
			return state;
		}

		function useTavernCoordination(sessionId, revision) {
			const [state, setState] = React.useState(function () { return tavernCoordination.getSnapshot(sessionId); });
			React.useEffect(function () { return tavernCoordination.subscribe(sessionId, setState); }, [sessionId]);
			React.useEffect(function () { tavernCoordination.invalidate(sessionId); }, [sessionId, revision]);
			return state;
		}

// @include-esm runtime/conversation-lifecycle.js as conversationLifecycleClient
        const { createPlayWorkspaceResolver, createSessionListRecoveryModule, createConversationHostAdapter,
            createConversationAttemptStore, createConversationLifecycleModule, createConversationPrewarmModule,
            createStartChatRequest } = conversationLifecycleClient;

// @include-esm st-compat/virtual-dom-host.js as stVirtualDomClient
        const {
            ST_VIRTUAL_DOM_CATEGORIES,
            ST_VIRTUAL_DOM_SPECS,
            ST_VIRTUAL_DOM_SPEC_BY_ID,
            installStVirtualDomHost,
            syncStVirtualDomState,
            notifyStVirtualDomNewChat,
            subscribeStExtensionsMenuItems,
            getStExtensionsMenuItems,
            uninstallStVirtualDomHost,
            isStVirtualDomNode,
            resolveStVirtualSendButton
        } = stVirtualDomClient;
// @include st-compat/index.js
        const stCompatHostBridge = registerStCompatHostBridge({ window: typeof window !== "undefined" ? window : null, virtualDom: stVirtualDomClient });
        // 宿主侧 LWB 兼容桥改为按需惰性激活（仅在打开含 ST/LWB 特征的卡片、启动脚本沙箱
        // 或渲染使用 LWB 接口的消息 iframe 时由 ensureHostInstalled() 挂载），避免纯 DSH 原生卡空转。

// @include features/reasoning-stream.js

// @include features/disable-enter-send.js

// @include features/composer-selection-guard.js

// @include features/send-stop-guard.js

// @include features/play-events.js

// @include ui/error-center.js

// @include ui/lazy-details.js

// @include ui/visible-refresh.js


// @include runtime/host-artifacts.js

// @include runtime/helper-public-api.js
// @include runtime/helper-prompt-api.js
// @include runtime/helper-message-generation.js
// @include runtime/helper-compat-api.js
// @include runtime/helper-macro-api.js
// @include runtime/helper-display-api.js
// @include runtime/helper-generation-api.js
// @include runtime/helper-event-api.js
// @include-domain tavern-regex-engine.js
const tavernReasoningRegexEngine = createTavernRegexEngine();
function formatTavernReasoningText(text, options = {}) {
    const source = String(text ?? "");
    const view = options && options.view;
    const scripts = Array.isArray(options?.scripts) ? options.scripts : (Array.isArray(view?.reasoningRegexScripts) ? view.reasoningRegexScripts : null);
    if (!source || !scripts || scripts.length === 0) return source;
    const charName = options.charName ?? view?.tavernHelper?.characterName ?? view?.card?.name ?? "";
    const userName = options.userName ?? view?.playerName ?? view?.tavernHelper?.playerName ?? "";
    const rawDepth = Number(options.depth);
    return tavernReasoningRegexEngine.applyTavernRegexText(source, scripts, {
        placement: 6,
        isMarkdown: true,
        isEdit: false,
        depth: Number.isFinite(rawDepth) && rawDepth >= 0 ? rawDepth : 0,
        charName: String(charName || ""),
        userName: String(userName || "")
    }).text;
}
// @include-domain tavern-helper-regex-api.js
// @include-domain response-classification.js
// @include-domain chat-import-batch.js
// @include refusal-notice.js
// @include runtime/embedded-card-images.js
// @include runtime/frame-document.js

// @include modules/host-theme.js

// @include runtime/helper-facade.js

        // Bounded, value-free timings shared by every card's initialization.
// @include runtime/helper-bootstrap.js

		// Only downloading is repeatable. Once evaluation starts, its effects are unknown.
// @include runtime/helper-loader.js

		// jQuery captures its owning document. Sharing the iframe's instance with
		// the host would still send $('body') into the hidden script iframe.
// @include runtime/helper-host.js

// @include runtime/helper-script-runtime.js

		// The execution owner holds the lease, signal subscription and sandbox as one lifetime.
		// A new session (including A -> B -> A) gets a distinct lease identity.
// @include runtime/script-execution.js

		// Guard pathological card resize loops without constraining normal long content.
// @include runtime/message-frame-lifecycle.js

		// Canvas text layout for floors that must reserve height before they mount.
// @include modules/floor-text-measure.js

// @include features/plugin-extensions.js
// @include features/send-motion.js
// @include features/native-composer.js
// @include features/player-action-draft.js

// @include features/reply-observer.js

// @include features/speech.js

// @include features/music.js

// @include features/cast-stage.js

// @include ui/message-frame.js

// @include modules/optimistic-story-transitions.js
// @include features/message-deletion.js
// @include features/debug-prefix-commands.js
// @include features/assistant-renderer.js

// @include features/narrative-damper-status.js
// @include features/story-transcript-data.js
// @include modules/story-external-history.js
// @include host/chat-flow.js
// @include modules/turn-rail.js
// @include modules/story-transition-cover.js
// @include features/story-transcript-list.js

// @include features/card-list.js

// @include-domain update-status-controller.js
// @include features/opening-setup-form.js
// @include features/opening-setup-template.js
// @include modules/card-update-dialog.js
// @include modules/script-card-update.js
// @include modules/about-dialog.js
// @include modules/host-compatibility.js
// @include features/sidebar.js

// @include-image-source masonry-grid.js
// @include features/scene-images.js
// @include modules/view-tabs.js
// @include features/settings.js
// @include features/vertex-region.js
// @include features/decision-models.js
// @include features/provider-routing.js

// @include features/prose-layout.js
// @include features/text-layout.js

// @include features/player-personas.js

// @include features/guide-library.js
// @include features/regex-library.js

// @include features/system-prompts.js
// @include features/card-personas.js

// @include features/resources-library.js

        // @include card-memory.js

// @include features/skills.js


// @include features/preset-library.js
// @include features/preset-hub.js


// @include features/worldbook-library.js

// @include features/worldbook-switcher.js

// @include features/transfer.js

// @include features/card-plugins.js

// @include features/card-library.js

// @include features/turn-history.js

// @include modules/conversation-settings.js
// @include ui/header-menu-portal.js
// @include features/conversation-header.js
// @include features/subagent-header-menu.js
// @include-domain play-interaction-flow.js
// @include features/play-interaction-panels.js
// @include features/workbench-linked-play.js
// @include features/play-controls.js

// @include-domain system-prompt-sections.cjs
// @include modules/context-window-model.js
// @include features/request-context.js
// @include features/polish-compare.js

// @include stage-session-binding.js
// @include stage-client-loader.cjs

// Clip export: the stage client replays a round on the isolated export page (dsh-tavern-stage clip-render.cjs) over
// these core names; the setters replace the core bindings the export page swaps out.
function clipReplayCore() {
    return {React, ReactDOM, avatarCache, bgManual, bgmPlayer, bindStageNavigation, bindStageViews, bubbleCharacter, bubbleMediaDescriptor, bubbleMoodList, bubbleStore,
        forkStageAudio, galEnter, galStageLifetime, segmentSpeechInput, spineRuntimeState, STAGE_HISTORY_SETTLE_MS, stageBlockPages, stagePageCards, stageReading, voicePlayer,
        get stageViews() {return stageViews;},
        set tavernSessionSignals(value) {tavernSessionSignals = value;}, set forkTtsScope(value) {forkTtsScope = value;},
        set clipExportTransport(value) {clipExportTransport = value;}, set packTransport(value) {packTransport = value;}};
}



		const storyTranscriptFeature = createTavernStoryTranscriptFeature({
			useCompactionState: playControlsFeature.useCompactionState,
			compactionProgressTitle: playControlsFeature.compactionProgressTitle,
			replyActions: {
				Receipt: playControlsFeature.TurnReceiptButton,
				Latest: playControlsFeature.LatestReplyActions,
				Menu: playControlsFeature.TurnMenu,
				RollbackTo: playControlsFeature.RollbackToTurnButton,
				Illustrate: assistantRendererFeature.IllustrateTurnAction,
				IllustrationDraft: TavernIllustrationDraft,
				PluginActions: TavernPluginMessageActions
			}
		});
		const inject = ["slots", "sessions", "workspaces", "layout", "connection", "conversation", "commandUi", "inputTriggers", "betterSidebar", "remote", "remote.commands", "remote.session", "tavernSessionSignals", "theme", "modelDirectories", "remote.settings"]; // host theme, shared model directory, settings writes (「能看图」)

		// @include tavern-presentation.js

		function installTavernComposerPlaceholder(locale) {
			const translate = locale.translate;
			const label = { zh: "下一步行动", en: "Next action" };
			// The native composer uses the same locale key for the hint and the textbox's accessible name.
			function translateWithTavernPlaceholder(namespace, key, params) {
				if (namespace === "conversation" && key === "placeholder.default") return locale.resolveText(label);
				return translate.call(this, namespace, key, params);
			}
			locale.translate = translateWithTavernPlaceholder;
			return function () {
				if (locale.translate === translateWithTavernPlaceholder) locale.translate = translate;
			};
		}

		function apply(ctx) {
			// The Tavern profile switch page names itself by side from this flag.
			window.__dshTavernLoaded = true;
			const syncLocale = typeof ctx.get === "function" ? ctx.get("locale") : ctx.locale;
			if (syncLocale) ctx.effect(() => attachTavernLocale(syncLocale), "dsh-tavern: i18n locale (sync)");
			ctx.inject(["locale"], child => {
				if (child.locale !== syncLocale) child.effect(() => attachTavernLocale(child.locale), "dsh-tavern: i18n locale");
				child.effect(() => installTavernComposerPlaceholder(child.locale), "dsh-tavern: composer placeholder");
			});
            installTavernPresentation(ctx);
            ctx.effect(() => installTavernUiControllers(window), "dsh-tavern: ui controllers");
            ctx.effect(() => tavernNativeComposer.install(window), "dsh-tavern: native composer");
            ctx.effect(() => tavernSendMotion.install(), "dsh-tavern: send motion");
            followTavernPagePlugins(ctx);
            // Stage registration is deferred until its optional client plugin mounts.
            const stageRegistrations = [];
            const stageEffect = run => stageRegistrations.push(run);
            stageEffect(({createNavigation}) => bindStageNavigation(createNavigation, ctx));
            stageEffect(({createViews}) => bindStageViews(createViews));
            // Local debug capture delegates to the same session and stage routes as the UI.
            // No endpoint, cursor writer or replay protocol: live never installs this adapter.
            // Registered in the core (not with the stage client): opening the session is what makes the
            // on-demand loader start the stage, so the route must exist before the stage does.
            ctx.effect(() => {
                // Debug launch fills this marker only in its isolated code copy; normal builds stay null. A string, not a
                // comment: the minified client keeps a string the builder cannot fold away (scripts/debug/install-capture-slot.mjs).
                const captureSlotMarker = "__DSH_DEBUG_CAPTURE_SLOT__";
                const captureSlot = captureSlotMarker.startsWith("{") ? JSON.parse(captureSlotMarker) : null;
                if (!captureSlot) return;
                const until = async (ready, tries) => { for (let wait = 0; wait < tries && !ready(); wait++) await new Promise(resolve => setTimeout(resolve, 50)); return ready(); };
                // plain: only open the session (the transcript as a player sees it), never entering its stage — also for a
                // card whose stage would first offer its setup wizard.
                const navigate = async ({ sessionId, turn, para = 1, plain = false }) => {
                    if (!sessionId || !Number.isSafeInteger(turn) || turn < 1 || !Number.isSafeInteger(para) || para < 1) throw new Error('Debug capture target refused');
                    await createSessionCompat(ctx.sessions, ctx.get("uiWorkspace")).open(sessionId);
                    // A card without a stage is not entered: the transcript hides under its session's stage
                    // (bubbles.js), so entering one that never mounts would leave the chat blank. The host decides
                    // this per card (view.stage); the stage client then loads for the open session.
                    if (!await until(() => liveTavernView.getSnapshot(sessionId)?.view, 200)) return { loaded: false, available: false };
                    if (plain) {
                        // A stage still entered (an earlier capture, or the player) is left as F12 「回聊天」 does.
                        if (galActive.get()) { galLeave(); await until(() => !galActive.get(), 200); }
                        return { loaded: true, available: false, plain: true };
                    }
                    if (!stageWantedOf(liveTavernView.getSnapshot(sessionId))) return { loaded: true, available: false };
                    if (!await until(() => stageNavigation && stageSessions.owner, 600)) throw new Error('Stage client did not start for the capture session');
                    bubbleStore.load(sessionId);
                    await until(() => bubbleStore.get(sessionId), 200);
                    const card = bubbleStore.get(sessionId);
                    if (!card?.cardPath || !card.config?.enabled) return { loaded: Boolean(card), available: false };
                    galEnter(sessionId, { turn, para });
                    // A round before the conversation's loaded window is not indexed, so the stage's navigation skipped it and the
                    // stage stayed on the previous round. Pull earlier pages through the backlog's 「加载更早」 route, then enter it.
                    const index = () => stageSessions.get(sessionId)?.getSnapshot().textIndex;
                    for (let wait = 0; wait < 200 && !index()?.size; wait++) await new Promise(resolve => setTimeout(resolve, 50));
                    if (index()?.size && !index().has(turn)) {
                        while (!index().has(turn) && stageSessions.owner.hasOlder(sessionId) && await stageSessions.owner.loadOlder(sessionId));
                        galEnter(sessionId, { turn, para });
                    }
                    const data = bubbleStore.get(sessionId);
                    return { loaded: Boolean(data), available: Boolean(data?.cardPath && data?.config?.enabled) };
                };
                window.forkCaptureNavigate = navigate;
                return () => { if (window.forkCaptureNavigate === navigate) delete window.forkCaptureNavigate; };
            }, 'dsh-tavern: debug capture navigation');
			ctx.effect(() => installFrameStorageBridge(window), "dsh-tavern: frame storage bridge");
			ctx.effect(() => forkStageAudio.install(window), "dsh-tavern: audio resume gesture");
			ctx.effect(() => installForkFonts(ctx), "dsh-tavern: layered local fonts");
			ctx.effect(function () { return tavernTextLayoutFeature.register(ctx); }, "dsh-tavern: text layout in appearance settings");
			// 每个模型服务自己的最大并行数，放在「模型」页该服务点「编辑」后展开的设置里（「自定义设置」上方）；
			// 服务端 provider-concurrency.js 对发往该服务的所有请求生效。宿主只给每行一个行内位置（按设置命名空间分发，
			// 所以按服务目录里的命名空间各登记一次），这里只放一个不占位的锚点，编辑器出现时把字段放进编辑器，样式沿用它自己的字段。
			ctx.inject(["remote.llm"], scope => {
				const { ProviderRouting, useProviderEditorMount } = createProviderRoutingFeature({ React, ReactDOM, rpc, HelpTip });
				// The editor is a direct child of the row; its 「自定义设置」 section is a direct <details> (0.2.2) or last FoldSection (0.3.0+).
				function ProviderParallelism(props) {
					const h = React.createElement, provider = props.provider.provider, anchor = React.useRef(null);
					const mount = useProviderEditorMount(anchor, "dsh-tavern-provider-parallelism");
					const [value, setValue] = React.useState(null);
					const [error, setError] = React.useState(""), [busy, setBusy] = React.useState(false);
					const read = settings => setValue(settings.providerParallelism?.[provider] ?? 4);
					React.useEffect(() => {
						if (!mount) return;
						setError("");
						let active = true;
						rpc("getTavernSettings").then(({settings}) => { if (active) read(settings); }, error => { if (active) setError("读取失败：" + error.message); });
						return () => { active = false; };
					}, [mount, provider]);
					const field = mount && value !== null ? ReactDOM.createPortal(h(InlineField, { setting: true, kind: "number", label: "最大并行数", integer: true, min: 1, max: 16, value, disabled: busy, error,
						help: h(HelpTip, { label: "最大并行数说明" }, "同时发给这个服务的请求最多这么多：正文、导演、后台任务和玩法卡都算在内，超出的排队。服务返回请求太多时会自动暂停一会并少发一些。改完立即生效，不用点应用。"),
						onCommit: async limit => {
							setBusy(true); setError("");
							try { read((await rpc("updateTavernSettings", { patch: { providerParallelism: { provider, limit } } })).settings); }
							catch (error) { setError(error.message); }
							finally { setBusy(false); }
						}
					}), mount.node) : null;
					return h(React.Fragment, null, h("span", { ref: anchor, hidden: true }), field);
				}
				// settings.models.provider-card 是 keyed 槽位：同一个 settingsNs 只能登记一个同优先级条目
				// （不同优先级会互相遮蔽，只渲染优先级最低者），因此所有渠道卡片扩展必须在同一组件内组合渲染。
				function ProviderCardExtras(props) {
					return React.createElement(
						React.Fragment,
						null,
						React.createElement(ProviderParallelism, props),
						React.createElement(ProviderRouting, props)
					);
				}
				const registered = new Set();
				function sync() {
					scope.remote.llm.listConfigurableProviders().then(result => {
						if (!result.ok) return;
						for (const { settingsNs } of result.value) {
							if (registered.has(settingsNs)) continue;
							registered.add(settingsNs);
							scope.effect(() => scope.slots.inject("settings.models.provider-card", () => scope.slots.register({
								name: "settings.models.provider-card", id: "dsh-tavern-provider-card-extras", key: settingsNs
							}, ProviderCardExtras)), "dsh-tavern: provider card extras for " + settingsNs);
						}
					}).catch(() => {});
				}
				sync();
				scope.effect(() => scope.remote.$on("llm/adapters-updated", sync), "dsh-tavern: provider card extras refresh");
			});
			ctx.effect(() => displayPreferences.start(), "dsh-tavern: global display preferences");
			ctx.effect(() => tavernInteractionDiagnostics.start(), "dsh-tavern: interaction diagnostics");
			if (!window.__dshTavernHeadless && window.location?.hostname !== "clip-export.invalid") {
				ctx.effect(() => createPluginLoadingWatchdog().start(), "dsh-tavern: plugin loading watchdog");
			}
			if (!window.__dshTavernHeadless && window.location?.hostname !== "clip-export.invalid") {
				if (ttsEnabledFeedBridge && typeof ctx.provide === "function") {
					ctx.provide("ttsEnabledFeed", ttsEnabledFeedBridge);
				}
				ctx.effect(() => {
					const client = createTavernWsRpcClient({
						openSocket: () => openTavernWsSocket(ctx.connection)
					});
					if (typeof document === "undefined" || document.visibilityState !== "hidden") client.start();
					tavernWsRpc = client;
					if (ttsEnabledFeedBridge) ttsEnabledFeedBridge.attach(client);
					const onWake = () => {
						if (typeof document === "undefined" || document.visibilityState !== "hidden") client.poke();
					};
					if (typeof window.addEventListener === "function") window.addEventListener("online", onWake);
					if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
						document.addEventListener("visibilitychange", onWake);
					}
					return () => {
						if (typeof window.removeEventListener === "function") window.removeEventListener("online", onWake);
						if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
							document.removeEventListener("visibilitychange", onWake);
						}
						if (ttsEnabledFeedBridge) ttsEnabledFeedBridge.detach(client);
						if (tavernWsRpc === client) tavernWsRpc = null;
						client.dispose();
					};
				}, "dsh-tavern: dedicated websocket rpc");
			}
			ctx.effect(() => syncTavernSubagentCatalogs(ctx.sessions, ctx.tavernSessionSignals), "dsh-tavern: subagent catalog synchronization");
			ctx.effect(() => syncTavernCardAgentResources(ctx.sessions), "dsh-tavern: card Agent resource refresh");
			// Public browser API for third-party plugins (docs/plugin-api.md). Provided before the
			// slot-renderer guard: on a host without the slot service this apply returns early, and
			// every client plugin that injects `tavernUi` (worldbook panel, runninghub, …) then stays
			// pending forever — one pending entry fails the whole web boot audit and the page dies
			// with "Failed to load plugins".
			tavernUiExtensions.service.ctx = ctx;
			tavernUiExtensions.attachHost(ctx);
			tavernUiExtensions.attachPanelOpener(function (tabId, sessionId, meta) {
				const seed = meta && typeof meta === "object" ? { type: tabId, meta: meta } : { type: tabId };
				return openTavernSidebarTab(ctx, seed, { sessionId: sessionId }).then(function (opened) {
					if (opened && typeof ctx.betterSidebar?.getSnapshot === "function" && typeof ctx.betterSidebar?.updateTab === "function" && meta && typeof meta === "object") {
						try {
							const snap = ctx.betterSidebar.getSnapshot();
							const existing = (snap?.tabs || []).find(function (t) { return t && t.type === tabId; });
							if (existing) ctx.betterSidebar.updateTab(existing.id, { meta: Object.assign({}, meta, { _openNonce: Date.now() }) });
						} catch (_) {}
					}
					if (opened) {
						try {
							const column = typeof ctx.get === "function" ? ctx.get("sidebarRight") : null;
							if (column && typeof column.isExpanded === "function" && column.isExpanded() === false && typeof column.toggleExpanded === "function") column.toggleExpanded();
						} catch (_) {}
					}
					return opened;
				});
			});
			if (typeof ctx.provide === "function") ctx.provide("tavernUi", tavernUiExtensions.service);
			if (tavernModernUi && typeof tavernModernUi.mountGlobalOverlayHost === "function") {
				const modernBridge = {
					rpc: rpc,
					t: function (key, params, fallback) {
						if (typeof globalThis.__dshTavernT === "function") {
							const out = globalThis.__dshTavernT(key, params);
							if (out !== undefined && out !== null) return out;
						}
						return fallback !== undefined ? fallback : key;
					},
					isZh: function () { return typeof isTavernZh === "function" ? isTavernZh() : true; },
					openSidebarTab: function (seed, options) { return openTavernSidebarTab(ctx, seed, options); },
					notifyDataChanged: function (topics, source) { if (typeof notifyTavernDataChanged === "function") notifyTavernDataChanged(topics, source); },
					notifySettingsChanged: function () { if (typeof notifyTavernDataChanged === "function") notifyTavernDataChanged(["settings"], "ui"); },
					reportError: function (contextLabel, error) { if (typeof tavernErrorHub !== "undefined" && tavernErrorHub?.report) tavernErrorHub.report(contextLabel, error); },
					askConfirm: function (message, options) { return askTavernConfirm(message, options); },
					hostDshUi: DshUi,
					ctx: ctx,
					runtime: {
						liveTavernView: typeof liveTavernView !== "undefined" ? liveTavernView : null,
						tavernErrorHub: typeof tavernErrorHub !== "undefined" ? tavernErrorHub : null,
						tavernCardImageUrl: typeof tavernCardImageUrl === "function" ? tavernCardImageUrl : null,
						noteTavernCardCoverChanged: typeof noteTavernCardCoverChanged === "function" ? noteTavernCardCoverChanged : null,
						importTavernCardFile: typeof importTavernCardFile === "function" ? importTavernCardFile : null,
						openSettingsSection: typeof openSettingsSection === "function" ? openSettingsSection : null,
						packClient: typeof packClient === "function" ? packClient : null,
						packNav: typeof packNav !== "undefined" ? packNav : null,
					}
				};
				ctx.effect(function () {
					return tavernModernUi.mountGlobalOverlayHost(ReactDOMClient, modernBridge, mobileEnabled ? mobileAdapter(ctx) : undefined);
				}, "dsh-tavern: modern ui overlay host");
			}
			if (typeof ctx.provide === "function") ctx.provide("tavernLauncherUi", {
				AboutModal: TavernAboutModal,
				HostCompatibility: TavernLauncherHostCompatibility
			});
			// The asset workbench is a plain render endpoint this plugin owns (the library tab body).
			// Provide it here as well: `dsh-asset-library` injects it, and when only the play session
			// registered it the library stayed pending until a chat was opened — a pending client entry
			// fails the whole web boot audit.
			if (typeof ctx.provide === "function") provideAssetPackWorkbench(ctx);
			const slots = ctx.slots;
			if (slots === undefined) return;
			if (ctx.betterSidebar) {
				ctx.effect(() => registerTab(ctx.betterSidebar, {
					id: "dsh-tavern:stage-config", title: (globalThis.__dshTavernT?.("common.62fff889") ?? "舞台引擎"), order: 9.75, single: true,
					component: TavernStageConfigTab
				}), "dsh-tavern: stage config tab");
				tavernUiExtensions.service.registerStartGroup({ title: (globalThis.__dshTavernT?.("main.c488f281") ?? "舞台装置"), tabs: ["dsh-tavern:bubbles", "dsh-tavern:stage-config"] });
			}
			// Registered with the core, not with the optional stage client: its page holds and waits for the client itself
			// (StageClientWait), so a tab left open while the client is unloaded keeps its view.
			if (ctx.betterSidebar) ctx.effect(() => registerTab(ctx.betterSidebar, {
				// the tab reads 「舞台设置」 (「Tavern 舞台」 was cut off).
				id: "dsh-tavern:bubbles", title: (globalThis.__dshTavernT?.("common.cdac55c5") ?? "舞台设置"), order: 9, single: true,
				icon: function (size) { const s = size || 16; return React.createElement("svg", { width: s, height: s, viewBox: "0 0 16 16", fill: "none", "aria-hidden": true },
					React.createElement("rect", { x: 1.5, y: 2.5, width: 4, height: 4, rx: 1.2, stroke: "currentColor", strokeWidth: 1.2 }),
					React.createElement("path", { d: "M7.5 3.5h6.5M7.5 6h4.5M1.5 10.5h13M1.5 13h9", stroke: "currentColor", strokeWidth: 1.2, strokeLinecap: "round" })); },
				component: props => React.createElement(TavernStageTab, props)
			}), "dsh-tavern: dialogue bubbles tab");
			if (ctx.betterSidebar) ctx.effect(() => registerTab(ctx.betterSidebar, {
				id: "dsh-tavern:card-scripts", title: (globalThis.__dshTavernT?.("common.e885e041") ?? "卡片脚本"), order: 10, single: true,
				component: props => React.createElement(CardScriptsTab, props)
			}), "dsh-tavern: card helper scripts tab");
            const registerLocalizedViewSlot = function (id, order, key, fallback, injectFn, Component) {
                return slots.inject("conversation.view", () => {
                    const currentLabel = () => (globalThis.__dshTavernT?.(key) ?? fallback);
                    let label = currentLabel();
                    let disposeSlot = slots.register({ name: "conversation.view", id, order, label, inject: injectFn }, Component);
                    if (typeof subscribeTavernLocale !== "function") return disposeSlot;
                    let disposed = false;
                    const unsub = subscribeTavernLocale(() => {
                        if (disposed) return;
                        const next = currentLabel();
                        if (next === label) return;
                        label = next;
                        if (typeof disposeSlot === "function") { try { disposeSlot(); } catch (_) {} }
                        disposeSlot = slots.register({ name: "conversation.view", id, order, label, inject: injectFn }, Component);
                    });
                    return () => {
                        disposed = true;
                        try { unsub(); } catch (_) {}
                        if (typeof disposeSlot === "function") { try { disposeSlot(); } catch (_) {} }
                    };
                });
            };
            ctx.effect(() => registerLocalizedViewSlot("dsh-tavern:full-context", 11, "common.b05d4d87", (globalThis.__dshTavernT?.("common.b05d4d87") ?? "完整上下文"), sessionId => ({ contextSessionId: sessionId }), FullRequestContextView), "dsh-tavern: full request context");
            ctx.effect(() => registerLocalizedViewSlot("dsh-tavern:gallery", 12, "common.7032f8c7", (globalThis.__dshTavernT?.("common.7032f8c7") ?? "画廊"), sessionId => ({ gallerySessionId: sessionId }), SceneImageGallery), "dsh-tavern: picture gallery");
            registerTavernCardImageMenu(ctx);
            ctx.effect(() => registerLocalizedViewSlot("dsh-tavern:polish", 13, "common.9b35f7e7", (globalThis.__dshTavernT?.("common.9b35f7e7") ?? "精修"), sessionId => ({ polishSessionId: sessionId }), PolishComparisonView), "dsh-tavern: polish comparison");
            // 顶部标签（对话/轨迹/完整上下文/画廊/精修）的设置：设置页读这份
            // 目录，标签行由 installTavernViewTabLayout 按保存的顺序显示或隐藏。
            ctx.effect(function () {
                const publish = function () { tavernViewTabCatalog.publish(tavernViewTabEntries(slots)); };
                const dispose = typeof slots.subscribe === "function" ? slots.subscribe("conversation.view", publish) : function () { };
                publish();
                return dispose;
            }, "dsh-tavern: view tab catalog");
            ctx.effect(function () { return installTavernHostSessionHeaderViewTabs({ slots: slots, ui: DshUi, reactDom: ReactDOM }); }, "dsh-tavern: host session header view tabs");
            ctx.effect(function () { return installTavernViewTabLayout({ document: document, slots: slots }); }, "dsh-tavern: view tab layout");
			const signals = ctx.tavernSessionSignals;
			if (!signals || typeof signals.subscribe !== "function") throw new Error((globalThis.__dshTavernT?.("main.38b601a9") ?? "DSH Tavern Remote 状态流不可用"));
			tavernSessionSignals = signals;
			ctx.effect(function () { return function () { if (tavernSessionSignals === signals) tavernSessionSignals = undefined; }; }, "dsh-tavern: remote session signals");
			ctx.effect(function () { return tavernRuntimeGenerationMonitor.start(); }, "dsh-tavern: runtime generation monitor");
            ctx.effect(() => installStCompatClientHttpLayer({
                window,
                rpc,
                onCardMutated: sessionId => { liveTavernView.invalidate(sessionId); notifyTavernDataChanged(["cards"], "st-compat-http"); },
                onCardUpdated: sessionId => { liveTavernView.invalidate(sessionId); notifyTavernDataChanged(["cards"], "script-card-update"); }
            }), "dsh-tavern: st-compat http layer & card script update");
            // Host shortcuts and exit registration; the plugin starts its own session runtime.
            stageEffect(() => galStageShortcut(ctx), "dsh-tavern: stage keyboard shortcut");
            stageEffect(() => galStageLifetime(), "dsh-tavern: stage visibility lifetime");
            installStageFrontend(ctx, signals, stageRegistrations);
			function reconcileLibraryTabTitles() {
				if (!ctx.betterSidebar || typeof ctx.betterSidebar.getSnapshot !== "function" || typeof ctx.betterSidebar.updateTab !== "function") return;
				const snapshot = ctx.betterSidebar.getSnapshot();
				const state = snapshot.state;
				if (!state) return;
				const retiredTabs = [];
				// A single page's title is its registered type's (the panel registry), so a renamed panel's open tab follows it.
				function expectedTitle(type) {
					const descriptor = typeof ctx.betterSidebar.getTab === "function" ? ctx.betterSidebar.getTab(type) : undefined;
					if (!descriptor || descriptor.single !== true) return undefined;
					return typeof descriptor.title === "function" ? descriptor.title() : descriptor.title;
				}
				function visit(node) {
					if (!node) return;
					if (node.kind === "split") {
						(node.children || []).forEach(visit);
						return;
					}
					(node.tabs || []).forEach(function (tab) {
						// 已下线或并入“预设”标签页的旧标签页自动关闭。
						if (tab.type === "dsh-tavern:boundary-prompts" || tab.type === "dsh-tavern:bypass-plans" || tab.type === "dsh-tavern:system-prompts" || tab.type === "dsh-tavern:user-profile") { retiredTabs.push(tab.id); return; }
						if (tab.title === "开始" && typeof isTavernZh === "function" && !isTavernZh()) { ctx.betterSidebar.updateTab(tab.id, { title: "Start" }); return; }
						if (tab.title === "Start" && typeof isTavernZh === "function" && isTavernZh()) { ctx.betterSidebar.updateTab(tab.id, { title: (globalThis.__dshTavernT?.("common.79cc871c") ?? "开始") }); return; }
						const title = expectedTitle(tab.type);
						if (title && tab.title !== title) ctx.betterSidebar.updateTab(tab.id, { title: title });
					});
				}
				visit(state.splits);
				visit(state.bottomSplits);
				if (typeof ctx.betterSidebar.closeTab === "function") retiredTabs.forEach(function (tabId) { ctx.betterSidebar.closeTab(tabId, snapshot.sessionId ? { sessionId: snapshot.sessionId } : undefined); });
			}
			function resourceMention(kind, path, label) {
				const safePath = String(path || "").replace(/\\/g, "/").replace(/["\r\n]/g, "");
				const safeLabel = String(label || safePath.split("/").pop() || (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书")).replace(/[\]\r\n]/g, "");
				return kind === "worldbook" ? "@[" + safeLabel + "](tavern-worldbook:" + encodeURIComponent(safePath) + ")" : "@\"" + safePath + "\"";
			}
			function withMention(draft, mention) {
				if (!mention) return draft;
				return draft.trim() === "" ? mention : draft + (/\s$/.test(draft) ? "" : " ") + mention;
			}
			function appendMention(sessionId, kind, path, label) {
				try {
					const actx = ctx.sessions.scope(sessionId);
					const conversation = ctx.get("conversation");
					if (!actx || !conversation) throw new Error((globalThis.__dshTavernT?.("common.55a6bee6") ?? "当前对话输入框不可用"));
					const input = conversation.input.for(actx);
					const snapshot = input.state.getSnapshot();
					if (kind === "card" && input.draftEditor && (!snapshot.phase || snapshot.phase === "plain") && !input.editor?.isComposing?.()) {
						const safePath = String(path || "").replace(/\\/g, "/").replace(/["\r\n]/g, "");
						if (safePath) {
							const clip = "@\"" + safePath + "\"";
							const cardName = String(label || safePath.replace(/^cards\//, "").replace(/\.json$/i, "")).trim() || safePath;
							const existingText = String(snapshot.draft || "");
							const sep = existingText.trim() === "" ? "" : (/\s$/.test(existingText) ? "" : " ");
							const offset = existingText.length + sep.length;
							const nextText = existingText + sep + clip + " ";
							const nextRefs = (snapshot.occurrences || []).map(function (ref) {
								return { source: ref.source, ref: ref.ref, label: ref.label, clipboardText: ref.clipboardText, offset: ref.offset, length: ref.length };
							}).concat([{ source: "tavern-card-ref", ref: safePath, label: cardName, clipboardText: clip, offset: offset, length: clip.length }]);
							input.setDraft({ text: nextText, references: nextRefs });
							if (typeof input.focus === "function") input.focus();
							return;
						}
					}
					input.setDraft(withMention(snapshot.draft, resourceMention(kind, path, label)));
				} catch (err) {
					console.warn("dsh-tavern: resource mention failed", err);
					tavernErrorHub.report((globalThis.__dshTavernT?.("common.93c71c2e") ?? "在对话中引用"), err);
				}
			}
			function appendDraftBlock(sessionId, text) {
				try {
					const block = String(text || "").trim();
					if (!block) return;
					const actx = ctx.sessions.scope(sessionId);
					const conversation = ctx.get("conversation");
					if (!actx || !conversation) throw new Error((globalThis.__dshTavernT?.("common.55a6bee6") ?? "当前对话输入框不可用"));
					const input = conversation.input.for(actx);
					const current = String(input.state.getSnapshot().draft || "");
					input.setDraft(current.trim() === "" ? block : current.trimEnd() + "\n\n" + block);
				} catch (err) {
					console.warn("dsh-tavern: append draft block failed", err);
					tavernErrorHub.report((globalThis.__dshTavernT?.("main.3a31f6ec") ?? "填充游玩记录引用"), err);
				}
			}
			function cleanWorkspaceDraft(sessionId) {
				const input = ctx.get("conversation").input.for(ctx.sessions.scope(sessionId));
				let busy = false, stopped = false;
				async function clean() {
					const draft = String(input.state.getSnapshot().draft || "");
					// Drafts saved before the tags begin the task with the original heading.
					const taskStart = [draft.indexOf("<card_task>"), draft.indexOf("【卡片任务：")].find(index => index >= 0) ?? -1;
					if (busy || stopped || !(draft.startsWith("<card_workspace>\n") || draft.startsWith("【当前 Tavern 资源工作区】")) || taskStart < 0) return;
					busy = true;
					try {
						const result = await rpc("getCardTaskPrompt", { task: "edit" }, sessionId);
						const normalize = text => String(text || "").replace(/\s+/g, " ").trim();
						if (!stopped && result.legacyWorkspaceText && normalize(draft.slice(0, taskStart)) === normalize(result.legacyWorkspaceText) && input.state.getSnapshot().draft === draft) input.setDraft(draft.slice(taskStart));
					} catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("main.f31e47e0") ?? "整理工作区说明"), error); }
					finally { busy = false; }
				}
				const unsubscribe = input.state.subscribe(clean);
				void clean();
				return function () { stopped = true; unsubscribe(); };
			}
			// The selected resources are written into the task text: inside its <edit_target> /
			// <initial_script> / <reference_materials> block, otherwise at the end as before.
			async function injectTaskPrompt(sessionId, task, label, card, resources, taskSupplement) {
				const actx = ctx.sessions.scope(sessionId);
				const conversation = ctx.get("conversation");
				if (!actx || !conversation) throw new Error((globalThis.__dshTavernT?.("common.55a6bee6") ?? "当前对话输入框不可用"));
				const input = conversation.input.for(actx);
				const targetPath = card && card.path ? String(card.path).replace(/\\/g, "/").replace(/["\r\n]/g, "") : "";
				const mentions = (resources || []).map(function (resource) { return resourceMention(resource.kind, resource.path, resource.title); }).join(" ");
				const tagged = function (tag, text) { return "<" + tag + ">\n" + text + "\n</" + tag + ">"; };
				const appendMentions = function () { if (mentions) input.setDraft(withMention(String(input.state.getSnapshot().draft || ""), mentions)); };
				// Slash commands are skill IDs, not translatable prompt text.
				if (task === "writing-skill") {
					const references = String(input.state.getSnapshot().draft || "");
					const materials = tagged("reference_materials", withMention(references, mentions));
					input.setDraft("/create-writing-skill\n\n" + (globalThis.__dshTavernT?.("main.a661ffcb", { p0: materials }) ?? ("请根据引用的素材创建前台写作 Skill。\n\n" + materials)));
					return;
				}
				if (task === "mvu") {
					if (!targetPath) throw new Error((globalThis.__dshTavernT?.("main.f0c1a3ef") ?? "MVU 转换缺少目标人物卡"));
					const target = tagged("target_card", "@\"" + targetPath + "\"");
					input.setDraft("/adapt-dsht\n\n" + (globalThis.__dshTavernT?.("main.0777b8cb", { p0: target }) ?? (target + "\n\n请为这张卡制作 MVU 副本，并改用 DSH Tavern 内置候选项。")));
					appendMentions();
					return;
				}
				if (task === "create") {
					input.setDraft("/create-card\n\n" + (globalThis.__dshTavernT?.("main.afb9fe7a") ?? "我想新建一张人物卡。\n\n我的初步想法："));
					appendMentions();
					return;
				}
				if (task === "edit") {
					const draft = String(input.state.getSnapshot().draft || "");
					const supplement = [draft, taskSupplement].filter(Boolean).join("\n\n");
					const resourceSection = mentions ? "\n\n" + tagged("initial_script", mentions) : "";
					const extra = [resourceSection.trim(), supplement.trim()].filter(Boolean).join("\n\n");
					if (targetPath) {
						const clip = "@\"" + targetPath + "\"";
						const cardName = String((card && card.name) || targetPath.replace(/^cards\//, "").replace(/\.json$/i, "")).trim() || targetPath;
						const text = extra ? (clip + " " + extra) : (clip + " ");
						if (input.draftEditor) {
							input.setDraft({
								text: text,
								references: [{ source: "tavern-card-ref", ref: targetPath, label: cardName, clipboardText: clip, offset: 0, length: clip.length }]
							});
						} else {
							input.setDraft(text);
						}
					} else {
						input.setDraft(extra);
					}
					if (typeof input.focus === "function") input.focus();
					return;
				}
				const result = await rpc("getCardTaskPrompt", { task: task }, sessionId);
				if (result?.workbench) {
					if (result.text) input.setDraft(result.text);
					return;
				}
				const taskPrompt = String(result && result.text || "").trim();
				const draft = String(input.state.getSnapshot().draft || "");
				const supplement = [draft, taskSupplement].filter(Boolean).join("\n\n");
				const targetSection = targetPath ? "\n\n" + tagged("target_card", "@\"" + targetPath + "\"") : "";
				const resourceSection = mentions ? "\n\n" + tagged(task === "worldbook" || task === "preset" || task === "script" ? "edit_target" : "initial_script", mentions) : "";
				if (task === "debug-play") {
					input.setDraft((globalThis.__dshTavernT ? globalThis.__dshTavernT("main.2802ca60", { p0: taskPrompt + targetSection, p1: supplement.trim() }) : (taskPrompt + targetSection + "\n\n" + supplement.trim() + "\n\n请排查引用的游玩记录，说明异常原因和修改建议。")));
					appendMentions();
					return;
				}
				const taskText = "<card_task>" + label + "</card_task>" + targetSection + "\n\n" + taskPrompt + resourceSection;
				input.setDraft(taskText + (supplement ? "\n\n" + supplement : ""));
			}
			registerTavernStartPage(ctx, slots);
			registerTavernPhonePanel(ctx);
			playControlsFeature.register({ ctx: ctx, slots: slots });
			messageDeletionFeature.register({ ctx: ctx, slots: slots });
			debugPrefixCommandsFeature.register({ ctx: ctx });
			assistantRendererFeature.register({ ctx: ctx, slots: slots });
			storyTranscriptFeature.register({ ctx: ctx, slots: slots });
			tavernReplyObserverFeature.register({ ctx: ctx, slots: slots });
			ctx.inject(["inputTriggers"], function (child) {
				if (!child.inputTriggers || typeof child.inputTriggers.registerSource !== "function") return;
				child.effect(function () {
					return child.inputTriggers.registerSource({
						trigger: "@",
						name: "tavern-card-ref",
						showGroupTitle: false,
						candidates: function () { return Promise.resolve([]); },
						onPick: function () { return undefined; },
						codec: {
							clipboardText: function (ref) { return "@\"" + String(ref || "") + "\""; },
							serialize: function (ref) { return Promise.resolve("@\"" + String(ref || "") + "\""); }
						}
					});
				}, "dsh-tavern: card reference serializer");
			});
			ctx.effect(() => slots.inject("conversation.input.dock", () => slots.register({
				name: "conversation.input.dock", id: "dsh-tavern-player-action-draft", order: 500
			}, function (props) {
				const scope = ctx.sessions.scope(props.sessionId);
				const conversation = ctx.get("conversation");
				if (!scope || !conversation || (typeof props.useAccess === "function" && props.useAccess("session/prompt") === false)) return null;
				return React.createElement(TavernPlayerActionComposer, {
					sessionId: props.sessionId,
					input: conversation.input.for(scope),
					openCard: function (cardPath) {
						if (!cardPath) return;
						void openTavernSidebarTab(ctx, { type: "dsh-tavern:cards", meta: { cardPath: cardPath } }, { sessionId: props.sessionId }).then(function (opened) {
							if (opened) expandTavernRightColumn(ctx);
						});
					}
				});
			})), "dsh-tavern: player action draft");
			ctx.effect(function () {
				return slots.inject("conversation.input.right", function () { return slots.register({
					name: "conversation.input.right",
					id: "dsh-tavern-background-model",
					order: 100
				}, function (props) { return React.createElement(TavernBackgroundModelLabel, Object.assign({}, props, { sessions: ctx.sessions })); }); });
			}, "dsh-tavern: background model label");
			ctx.effect(function () {
				return slots.inject("settings.section", function () { return slots.register({
					name: "settings.section",
					id: "dsh-tavern",
					order: 110,
					label: function () { return "DSH Tavern"; },
                    children: { "settings.tavern.appearance": { kind: "list", scope: "root" } }
				}, function (props) { return React.createElement(TavernSettingsSection, Object.assign({}, props, { sessions: ctx.sessions })); }); });
			}, "dsh-tavern: settings section");
			// 决策模型 is a section of 设置 › 模型, under 添加模型提供商 (the host's settings.models.footer slot).
			ctx.effect(() => slots.inject("settings.models.footer", () => slots.register({
				name: "settings.models.footer", id: "dsh-tavern-decision-models", order: 100
			}, DecisionModelsSection)), "dsh-tavern: decision models on the models page");
			if (typeof document !== "undefined") ctx.effect(() => installSettingsNavIcons(slots, document), "dsh-tavern: settings navigation icons");
			createVertexRegionFeature({ React: React, rpc: rpc, SearchBox: SearchBox, InlineField: InlineField }).register(ctx);
			// The voice plugin's 配音 page lists browser speech as a 语音服务 row; the 🔊 line button speaks through the voice
			// service, so the Tavern has no speech settings of its own.
			ctx.provide("ttsBrowserSpeech", browserSpeechService);
            // 叙事阻尼器的设置面板不在这里：它是内置插件 dsh-tavern-narrative-damper 的侧栏面板，
            // 宿主设置里不再有这一页（宿主只管引擎，面板随插件启停）。
            ctx.effect(function () {
                return slots.inject("settings.section", function () { return slots.register({ name:"settings.section", id:"dsh-tavern-plugins", order:113, label:() => (globalThis.__dshTavernT?.("common.18b29b1e") ?? "酒馆插件") }, TavernPluginsSettingsSection); });
            }, "dsh-tavern: plugins settings section");
            ctx.effect(function () {
                return slots.inject("settings.section", function () { return slots.register({
                    name: "settings.section",
                    id: "dsh-tavern-about",
                    order: 115,
                    label: function () { return globalThis.__dshTavernI18n?.isZh?.() === false ? "About" : "关于"; }
                }, TavernAboutSection); });
            }, "dsh-tavern: about settings section");
			// 系统提示词与卡片工作台性格在「预设」标签页（preset-hub.js）。

			presetLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
			ctx.effect(() => registerTab(ctx.betterSidebar, { id: "dsh-tavern:player-personas", title: (globalThis.__dshTavernT?.("common.3a7693f9") ?? "人设管理"), order: 5, single: true,
				component: props => React.createElement(PlayerPersonaTab, { sessionId: props.scope.sessionId, invalidateView: liveTavernView.invalidate }) }), "dsh-tavern: player personas tab");
			resourcesLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
            ctx.effect(() => registerTab(ctx.betterSidebar, { id: "dsh-tavern:guide-library", title: (globalThis.__dshTavernT?.("common.75f5f0a8") ?? "Guide 库"), order: 9, single: true, component: GuideLibraryTab }), "dsh-tavern: guide library");
			ctx.effect(() => registerTab(ctx.betterSidebar, { id: "dsh-tavern:skills", title: (globalThis.__dshTavernT?.("common.7b0eeec8") ?? "Skill 库"), order: 8, single: true, component: props => React.createElement(TavernSkillsTab, { sessionId: props.scope.sessionId }) }), "dsh-tavern: Skill library");
            ctx.effect(() => registerTab(ctx.betterSidebar, { id: "dsh-tavern:card-memory", title: (globalThis.__dshTavernT?.("common.d8bab27c") ?? "改卡记忆"), order: 9, single: true, component: props => React.createElement(TavernCardMemoryTab, { sessionId: props.scope.sessionId }) }), "dsh-tavern: card memory");
            ctx.effect(() => registerTab(ctx.betterSidebar, { id: "dsh-tavern:regex-library", title: (globalThis.__dshTavernT?.("common.195e738d") ?? "正则库"), order: 9, single: true, component: RegexLibraryTab }), "dsh-tavern: regex library");
			worldBookLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
			ctx.effect(function () {
				return worldBookSwitcherFeature.register({
					ctx: ctx,
					openLibrary: function (source, sessionId) {
						return openTavernSidebarTab(ctx, { type: "dsh-tavern:worldbooks", meta: source ? { worldBookSource: source } : null }, { sessionId: sessionId });
					}
				});
			}, "dsh-tavern: worldbook switcher panel");
cardLibraryFeature.register({ ctx: ctx, appendMention: appendMention });
			transferFeature.register({ ctx: ctx });
			ctx.effect(function () {
				reconcileLibraryTabTitles();
				const unsubState = typeof ctx.betterSidebar.subscribeState === "function" ? ctx.betterSidebar.subscribeState(reconcileLibraryTabTitles) : function () {};
				const unsubLocale = typeof subscribeTavernLocale === "function" ? subscribeTavernLocale(reconcileLibraryTabTitles) : function () {};
				return function () {
					try { unsubLocale(); } catch (_) {}
					if (typeof unsubState === "function") unsubState();
				};
			}, "dsh-tavern: reconcile persisted library tab titles");
			ctx.effect(function () {
				function invalidateLiveView(event) { if (tavernDataChangeAffects(event, ["sessions", "cards", "presets", "worldbooks", "scripts"], "live-view")) liveTavernView.invalidate(); }
				window.addEventListener("dsh-tavern-data-changed", invalidateLiveView);
				return function () { window.removeEventListener("dsh-tavern-data-changed", invalidateLiveView); };
			}, "dsh-tavern: live Tavern view invalidation");
			tavernShellFeature.register({ ctx: ctx, slots: slots, appendMention: appendMention, appendDraftBlock: appendDraftBlock, injectTaskPrompt: injectTaskPrompt, cleanWorkspaceDraft: cleanWorkspaceDraft });
		}

		exports.TavernMessageFrame = TavernMessageFrame;
		exports.TavernPersistentStatusRuntime = TavernPersistentStatusRuntime;
		exports.createTavernMessageFrameLifecycle = createTavernMessageFrameLifecycle;
		exports.createTavernScriptExecutionModule = createTavernScriptExecutionModule;
		exports.createTavernScriptSessionOwner = createTavernScriptSessionOwner;
		exports.createTavernSessionRetention = createTavernSessionRetention;
		exports.createRetainedTavernFrames = createRetainedTavernFrames;
		exports.createMvuBundleLoader = createMvuBundleLoader;
		exports.TavernMvuLoadRecovery = TavernMvuLoadRecovery;
		exports.findTavernQuoteRanges = findTavernQuoteRanges;
        exports.installTavernTextColors = installTavernTextColors;
        exports.TavernColoredMarkdown = TavernColoredMarkdown;
        exports.clipReplayCore = clipReplayCore;
        exports.apply = apply;
		exports.createTurnHistoryProjection = createTurnHistoryProjection;
		exports.createTurnErrorControls = createTurnErrorControls;
		exports.createStepFoldControls = createStepFoldControls;
		exports.createSupersededErrorProjection = createSupersededErrorProjection;
		exports.inject = inject;
		exports.buildOpeningPreviewDocument = buildOpeningPreviewDocument;
		exports.buildTavernFrameDocument = buildTavernFrameDocument;
		exports.openingPreviewSelection = openingPreviewSelection;
		exports.tavernReplyReveal = tavernReplyReveal;
		exports.syncTavernSubagentCatalogs = syncTavernSubagentCatalogs;
		exports.syncTavernCardAgentResources = syncTavernCardAgentResources;
		exports.applyTavernVariableReceipt = applyTavernVariableReceipt;
		exports.createTavernHelperTransport = createTavernHelperTransport;
		exports.createTavernInitializationTiming = createTavernInitializationTiming;
		exports.createTavernHelperEventBus = createTavernHelperEventBus;
		exports.buildTavernHelperScriptDocument = buildTavernHelperScriptDocument;
        exports.startTavernHelperFromMessage = startTavernHelperFromMessage;
        exports.createTavernChatDataFacade = createTavernChatDataFacade;
        exports.createTavernHistoryReader = createTavernHistoryReader;
        exports.expandTavernOpeningWindow = expandTavernOpeningWindow;
		exports.createTavernHostStylesheetBridge = createTavernHostStylesheetBridge;
		exports.createTavernPanelRegistry = createTavernPanelRegistry;
		exports.createTavernCardAppPresence = createTavernCardAppPresence;
		exports.createTavernCardAppDock = createTavernCardAppDock;
		exports.installFrameStorageBridge = installFrameStorageBridge;
		exports.createTavernHelperScriptRuntime = createTavernHelperScriptRuntime;
		exports.ensureTavernHostJQuery = ensureTavernHostJQuery;
		exports.installTavernTrustedHostFacade = installTavernTrustedHostFacade;
		exports.ST_VIRTUAL_DOM_CATEGORIES = ST_VIRTUAL_DOM_CATEGORIES;
		exports.ST_VIRTUAL_DOM_SPECS = ST_VIRTUAL_DOM_SPECS;
		exports.ST_VIRTUAL_DOM_SPEC_BY_ID = ST_VIRTUAL_DOM_SPEC_BY_ID;
		exports.ST_TAVERN_EVENTS = ST_TAVERN_EVENTS;
		exports.installStCompatClientHttpLayer = installStCompatClientHttpLayer;
		exports.installStVirtualDomHost = installStVirtualDomHost;
		exports.syncStVirtualDomState = syncStVirtualDomState;
		exports.notifyStVirtualDomNewChat = notifyStVirtualDomNewChat;
		exports.subscribeStExtensionsMenuItems = subscribeStExtensionsMenuItems;
		exports.getStExtensionsMenuItems = getStExtensionsMenuItems;
		exports.uninstallStVirtualDomHost = uninstallStVirtualDomHost;
        exports.loadTavernHelperModule = loadTavernHelperModule;
        exports.installTavernBackgroundModel = installTavernBackgroundModel;
        exports.mountTavernLegacyMessage = mountTavernLegacyMessage;
        exports.mountTavernScriptLayer = mountTavernScriptLayer;
        exports.tavernScriptLayers = tavernScriptLayers;
        window.__dshTavernScriptLayers = function (sessionId, messageId) { return tavernScriptLayers(window.document, sessionId, messageId); };
		exports.releaseTavernHostJQueryHandlers = releaseTavernHostJQueryHandlers;
		exports.tavernScriptRuntimeReady = tavernScriptRuntimeReady;
		exports.clampTavernFrameHeight = clampTavernFrameHeight;
		exports.createTavernHelperContextUpdate = createTavernHelperContextUpdate;
		exports.applyTavernHelperContextUpdate = applyTavernHelperContextUpdate;
		exports.projectionPartsOf = projectionPartsOf;
		exports.createTavernPreviewWindow = createTavernPreviewWindow;
		exports.tavernStoryTurnForDshTurn = tavernStoryTurnForDshTurn;
		exports.tavernMvuReceiptForTurn = tavernMvuReceiptForTurn;
		exports.tavernUserTextForTurn = tavernUserTextForTurn;
		exports.createTavernFrameSlashExecutor = createTavernFrameSlashExecutor;
		exports.installTavernPlayerInputPersistence = installTavernPlayerInputPersistence;
		exports.createWorldBookLibraryRefreshModule = createWorldBookLibraryRefreshModule;
		exports.groupWorldBookEditorEntries = groupWorldBookEditorEntries;
		exports.worldBookLibraryRows = worldBookLibraryRows;
		exports.orderWorldBookLibraryRows = orderWorldBookLibraryRows;
		exports.groupPresetEntriesByPhase = groupPresetEntriesByPhase;
		exports.createCardLibraryRefreshModule = createCardLibraryRefreshModule;
		exports.tavernDataChangeAffects = tavernDataChangeAffects;
		exports.createLiveTavernViewModule = createLiveTavernViewModule;
        exports.createSessionViewReader = createSessionViewReader;
		exports.createSessionCompat = createSessionCompat;
		exports.createTavernRecentSessionRetention = createTavernRecentSessionRetention;
		exports.tavernMainSessionId = tavernMainSessionId;
		exports.sessionListAdapters = sessionListAdapters;
		exports.applyBodyRegenerationResult = applyBodyRegenerationResult;
		exports.createTavernCoordinationEventModule = createTavernCoordinationEventModule;
		exports.createTavernCoordinationConnection = createTavernCoordinationConnection;
		exports.createSessionRefreshController = createSessionRefreshController;
		exports.describeTavernActivity = describeTavernActivity;
		exports.deleteTavernCards = deleteTavernCards;
		exports.deleteTavernChats = deleteTavernChats;
		exports.askTavernCardChatRemoval = askTavernCardChatRemoval;
		exports.removeTavernCardChats = removeTavernCardChats;
		exports.groupTavernHistory = groupTavernHistory;
		exports.orderTavernHistory = orderTavernHistory;
		exports.sortTavernHistoryByActivity = sortTavernHistoryByActivity;
		exports.tavernHistoryStamp = tavernHistoryStamp;
		exports.createPlayWorkspaceResolver = createPlayWorkspaceResolver;
		exports.createSessionListRecoveryModule = createSessionListRecoveryModule;
		exports.createTavernFrameLifecycle = createTavernFrameLifecycle;
		exports.installOpeningHostComposer = installOpeningHostComposer;
        exports.installFrameHostComposer = installFrameHostComposer;
        exports.createTavernComposerWindow = createTavernComposerWindow;
        exports.installTavernModuleBlobScope = installTavernModuleBlobScope;
        exports.parseTavernInlineFragment = parseTavernInlineFragment;
        exports.TavernInlineFragment = TavernInlineFragment;
        exports.bindTavernFontZoom = bindTavernFontZoom;
        exports.tavernProviderRefusalNotice = tavernProviderRefusalNotice;
        exports.tavernModelRefusalNotice = tavernModelRefusalNotice;
        exports.renderTavernProjection = renderTavernProjection;
		exports.latestTavernUserTurn = latestTavernUserTurn;
		exports.createConversationLifecycleModule = createConversationLifecycleModule;
		exports.createConversationHostAdapter = createConversationHostAdapter;
		exports.createConversationPrewarmModule = createConversationPrewarmModule;
        exports.createConversationAttemptStore = createConversationAttemptStore;
		exports.resolveConversationChatBinding = resolveConversationChatBinding;
		exports.createResourcesLibraryFeatureModule = createResourcesLibraryFeatureModule;
		exports.createPresetLibraryFeatureModule = createExternalPresetAndBypassPlanFeatureModule;
		exports.createWorldBookLibraryFeatureModule = createWorldBookLibraryFeatureModule;
		exports.createCardLibraryFeatureModule = createCardLibraryFeatureModule;
		exports.createPlayControlsFeatureModule = createPlayControlsFeatureModule;
		exports.createTavernAssistantRendererFeatureModule = createTavernAssistantRendererFeatureModule;
		exports.createTavernStoryTranscriptDataModule = createTavernStoryTranscriptDataModule;
		exports.createTavernStoryTranscriptFeature = createTavernStoryTranscriptFeature;
		exports.createTavernOptimisticStoryTransitions = createTavernOptimisticStoryTransitions;
		exports.resolveTavernStoryRowTransitions = resolveTavernStoryRowTransitions;
		exports.applyTavernStoryRowOptimisticOverrides = applyTavernStoryRowOptimisticOverrides;
		exports.installTavernStoryExternalHistory = installTavernStoryExternalHistory;
		exports.createTavernShellFeatureModule = createTavernShellFeatureModule;
		exports.createTavernRuntimeGenerationMonitor = createTavernRuntimeGenerationMonitor;
		exports.createPluginLoadingWatchdog = createPluginLoadingWatchdog;
		exports.openSettingsSection = openSettingsSection;
		// @include modules/reply-reveal.js
		// @include modules/assistant-visibility.js
		installTavernAssistantVisibilityPatch(require);
		// @include modules/host-session-patch.js
		// The page's session history only: the server's headless card runtime and the clip-export page have none, and
		// would report the missing patch for the whole profile.
		if (!window.__dshTavernHeadless && window.location?.hostname !== 'clip-export.invalid') installTavernSessionHistoryPatch(require, rpc, liveTavernView.invalidate);
		return module.exports;
	})
});
