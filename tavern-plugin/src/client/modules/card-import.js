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
