		function groupPresetEntriesByPhase(preset) {
			const result = { front: [], middle: [], back: [], unassigned: [] };
			const entries = preset?.entries || [], assigned = new Set();
			["front", "middle", "back"].forEach(function (phase) {
				(preset?.dshPreset?.[phase] || []).forEach(function (item) {
					const entry = Number.isInteger(item.source?.sourcePromptIndex) ? entries.find(entry => entry.sourcePromptIndex === item.source.sourcePromptIndex) : entries.find(entry => entry.entryKey === (item.id || item.entryKey));
					if (entry && !assigned.has(entry)) { assigned.add(entry); result[phase].push(entry); }
				});
			});
			result.unassigned = entries.filter(entry => !assigned.has(entry));
			return result;
		}


			function createExternalPresetAndBypassPlanFeatureModule() {
			function usePresetCatalog(sessionId, errorSink, visible) {
				const [catalog, setCatalog] = React.useState({ presets: [], activePresetPath: "", activePresetTitle: "", sessionMode: "" });
				function refresh() {
					return Promise.all([rpc("listPresets", {}, sessionId), readSessionViewAfterLive(sessionId)]).then(function (all) {
						const result = all[0] || {}; const view = all[1] && all[1].view;
						const next = { presets: result.presets || [], activePresetPath: result.activePresetPath || "", activePresetTitle: result.activePresetTitle || "", sessionMode: view && view.mode || "", runtimePreset: view && view.runtimePreset || null };
						setCatalog(next); if (errorSink) errorSink(""); return next;
					}, function (err) { if (errorSink) errorSink(String(err && err.message || err)); return null; });
				}
				useVisibleDataRefresh(visible, function (event) { return tavernDataChangeAffects(event, ["presets", "sessions"], "presets"); }, refresh, sessionId);
				return [catalog, refresh];
			}

			function ExternalPresetLibraryTab(props) {
            const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId);
				const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("presetLibrary.62edb1ba") ?? "酒馆预设库"));
				const [catalog, refresh] = usePresetCatalog(props.scope.sessionId, setError, props.visible);
				const [detailPath, setDetailPath] = React.useState("");
				const [preset, setPreset] = React.useState(null);
				const [entryDrafts, setEntryDrafts] = React.useState({});
				const dragEntry = React.useRef(null);
				const movingEntry = React.useRef(false);
				const [dragging, setDragging] = React.useState(false);
				const [regexDrafts, setRegexDrafts] = React.useState({});
				const [busy, setBusy] = React.useState(false);
				const [newEntry, setNewEntry] = React.useState(null);
				const presetGroups = React.useMemo(function () { return groupPresetEntriesByPhase(preset); }, [preset]);
				// Rows mount their editor only while expanded; closed <details> would still build every form.
				const [openRows, setOpenRows] = React.useState(function () { return new Set(); });
				function rowToggle(key) {
					return { open: openRows.has(key), onToggle: function (event) {
						const open = event.currentTarget.open;
						setOpenRows(function (current) {
							if (current.has(key) === open) return current;
							const next = new Set(current);
							if (open) next.add(key); else next.delete(key);
							return next;
						});
					} };
				}
				const h = React.createElement;
				async function importFile(file) {
					if (!file) return; setBusy(true); setError("");
					try { await rpc("importPreset", { payload: await parseTextResourceFile(file) }, props.scope.sessionId); await refresh(); notifyTavernDataChanged(["presets"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function selectPreset(path) {
					setBusy(true); setError("");
					try { await rpc("selectPreset", { path: path }, props.scope.sessionId); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function loadPreset(path) {
					setBusy(true); setError("");
					try { const result = await rpc("getPreset", { path: path }, props.scope.sessionId); setPreset(result.preset || null); setEntryDrafts({}); setRegexDrafts({}); setDetailPath(path); }
					catch (err) { setError(String(err && err.message || err)); }
					finally { setBusy(false); }
				}
				function entryValue(entry) { return { name: String(entry.name || ""), role: String(entry.role || "system"), content: String(entry.content || ""), enabled: entry.enabled === true }; }
				function regexValue(script) { return { name: String(script.name || ""), findRegex: String(script.findRegex || ""), replaceString: String(script.replaceString || ""), enabled: script.enabled === true }; }
				function entryDraft(entry) { return Object.assign({}, entryValue(entry), entryDrafts[entry.entryKey] || {}); }
				function regexDraft(script) { return Object.assign({}, regexValue(script), regexDrafts[script.regexKey] || {}); }
				function updateEntryDraft(entry, patch) { setEntryDrafts(function (current) { return Object.assign({}, current, { [entry.entryKey]: Object.assign({}, entryValue(entry), current[entry.entryKey] || {}, patch) }); }); }
				function updateRegexDraft(script, patch) { setRegexDrafts(function (current) { return Object.assign({}, current, { [script.regexKey]: Object.assign({}, regexValue(script), current[script.regexKey] || {}, patch) }); }); }
				async function movePresetEntry(entryKey, phase, beforeEntryKey = "") {
					if (!preset || busy || movingEntry.current || entryKey === beforeEntryKey) return;
					movingEntry.current = true; setBusy(true); setError("");
					try {
						const result = await rpc("movePresetEntry", { path: preset.path, entryKey, phase, beforeEntryKey, revision: preset.revision }, props.scope.sessionId);
						setPreset(result.preset); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets");
					} catch (error) { setError(String(error?.message || error)); }
					finally { movingEntry.current = false; setBusy(false); dragEntry.current = null; setDragging(false); }
				}
				function presetDropHandlers(phase, beforeEntryKey = "") {
					return {
						onDragOver: function (event) { if (dragEntry.current && !busy) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "move"; event.currentTarget.classList.add("is-drop-target"); } },
						onDragLeave: function (event) { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.classList.remove("is-drop-target"); },
						onDrop: function (event) {
							if (!dragEntry.current || busy) return;
							event.preventDefault(); event.stopPropagation(); event.currentTarget.classList.remove("is-drop-target");
							const key = dragEntry.current; dragEntry.current = null; setDragging(false);
							void movePresetEntry(key, phase, beforeEntryKey);
						}
					};
				}
				function openNewEntry() {
					const targetPath = preset && preset.path || catalog.activePresetPath || "";
					setNewEntry({ targetPath: targetPath, name: "", role: "system", content: "", error: "", busy: false });
				}
				function closeNewEntry() {
					setNewEntry(function (current) { return current && current.busy ? current : null; });
				}
				function patchNewEntry(patch) {
					setNewEntry(function (current) { return current ? Object.assign({}, current, patch) : current; });
				}
				async function createNewEntry() {
					if (!newEntry || newEntry.busy) return;
					const targetPath = String(newEntry.targetPath || "");
					const name = String(newEntry.name || "").trim();
					const content = String(newEntry.content || "");
					if (!targetPath) { patchNewEntry({ error: (globalThis.__dshTavernT?.("presetLibrary.0b1b8f6a") ?? "请选择目标预设") }); return; }
					if (!name) { patchNewEntry({ error: (globalThis.__dshTavernT?.("presetLibrary.73d4d3d8") ?? "请填写条目标题") }); return; }
					if (!content.trim()) { patchNewEntry({ error: (globalThis.__dshTavernT?.("presetLibrary.c0c1e2b7") ?? "请填写条目内容") }); return; }
					patchNewEntry({ busy: true, error: "" });
					try {
						const target = catalog.presets.find(function (item) { return item.path === targetPath; });
						await rpc("createPresetEntry", { path: targetPath, name: name, role: newEntry.role, content: content, revision: target && target.revision }, props.scope.sessionId);
						setNewEntry(null);
						await refresh();
						await loadPreset(targetPath);
						notifyTavernDataChanged(["presets", "sessions"], "presets");
					} catch (err) {
						patchNewEntry({ busy: false, error: String(err && err.message || err) });
					}
				}
				async function savePresetEntry(entry) {
					if (!preset) return; setBusy(true); setError("");
					const draft = entryDraft(entry);
					try { await rpc("updatePresetEntry", { path: preset.path, entryKey: entry.entryKey, patch: { name: draft.name, role: draft.role, content: draft.content, enabled: draft.enabled } }, props.scope.sessionId); const result = await rpc("getPreset", { path: preset.path }, props.scope.sessionId); setPreset(result.preset || null); setEntryDrafts(function (current) { const next = Object.assign({}, current); delete next[entry.entryKey]; return next; }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function savePresetRegex(script) {
					if (!preset) return; setBusy(true); setError("");
					const draft = regexDraft(script);
					try { const result = await rpc("updatePresetRegex", { path: preset.path, regexKey: script.regexKey, patch: { name: draft.name, findRegex: draft.findRegex, replaceString: draft.replaceString, enabled: draft.enabled } }, props.scope.sessionId); setPreset(result.preset || null); setRegexDrafts(function (current) { const next = Object.assign({}, current); delete next[script.regexKey]; return next; }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function togglePresetEntry(entry) {
					if (!preset || entry.marker === true || !entry.edit || !Array.isArray(entry.edit.enabledPaths) || entry.edit.enabledPaths.length === 0) return;
					const enabled = entry.enabled !== true; setBusy(true); setError("");
					try { await rpc("updatePresetEntry", { path: preset.path, entryKey: entry.entryKey, patch: { enabled: enabled } }, props.scope.sessionId); const result = await rpc("getPreset", { path: preset.path }, props.scope.sessionId); setPreset(result.preset || null); setEntryDrafts(function (current) { if (!Object.prototype.hasOwnProperty.call(current, entry.entryKey)) return current; return Object.assign({}, current, { [entry.entryKey]: Object.assign({}, current[entry.entryKey], { enabled: enabled }) }); }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function togglePresetRegex(script) {
					if (!preset) return; const enabled = script.enabled !== true; setBusy(true); setError("");
					try { const result = await rpc("updatePresetRegex", { path: preset.path, regexKey: script.regexKey, patch: { enabled: enabled } }, props.scope.sessionId); setPreset(result.preset || null); setRegexDrafts(function (current) { if (!Object.prototype.hasOwnProperty.call(current, script.regexKey)) return current; return Object.assign({}, current, { [script.regexKey]: Object.assign({}, current[script.regexKey], { enabled: enabled }) }); }); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets"); }
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function rename(item) {
					const current = item.path.split("/").pop(); const name = await askTavernText({ title: (globalThis.__dshTavernT?.("presetLibrary.96114d38") ?? "重命名酒馆预设"), initialValue: current, maxLength: 120 });
					if (name === null || name === current) return;
					setBusy(true); setError("");
					try {
						const result = await rpc("renameResource", { path: item.path, name: name }, props.scope.sessionId);
						if (item.path === catalog.activePresetPath) await rpc("selectPreset", { path: result.resource.path }, props.scope.sessionId);
						await refresh(); if (detailPath === item.path) await loadPreset(result.resource.path); notifyTavernDataChanged(["presets", "sessions"], "presets");
					}
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function exportFile(item) {
					setBusy(true); setError("");
					try {
						const result = await rpc("exportPreset", { path: item.path }, props.scope.sessionId);
						downloadTavernBlob(new Blob([result.text], { type: "application/json" }), result.name || "preset.json");
					} catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				async function remove(item) {
					if (!await askConfirm((globalThis.__dshTavernT?.("presetLibrary.53784369") ?? "工作版和原版都会删除；已有对话保留。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.227f087b", { p0: item.title }) : ("删除酒馆预设“" + item.title + "”？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "preset" })) return;
					setBusy(true); setError("");
					try {
						if (item.path === catalog.activePresetPath) await rpc("selectPreset", { path: "" }, props.scope.sessionId);
						await rpc("deletePreset", { path: item.path }, props.scope.sessionId); setDetailPath(""); setPreset(null); await refresh(); notifyTavernDataChanged(["presets", "sessions"], "presets");
					}
					catch (err) { setError(String(err && err.message || err)); } finally { setBusy(false); }
				}
				return h(tavernModernUi.workbenches.PresetHub.PresetLibraryUi, {
					catalog, preset, detailPath, busy, error, groups: presetGroups, newEntry, dragging, dragEntry, setDragging,
					openRows, rowToggle, presetDropHandlers, entryValue, regexValue, entryDraft, regexDraft,
					updateEntryDraft, updateRegexDraft, movePresetEntry, togglePresetEntry, togglePresetRegex,
					savePresetEntry, savePresetRegex, openNewEntry, closeNewEntry, patchNewEntry, createNewEntry,
					importFile, selectPreset, loadPreset, rename, exportFile, remove, appendMention: props.appendMention,
					onBackHub: props.onBack,
					back: function () { setDetailPath(""); setPreset(null); }
				});
			}

			function register(input) {
				const ctx = input.ctx;
				const appendMention = input.appendMention;
				return ctx.effect(function () {
					const dispose = registerTab(ctx.betterSidebar, { id: "dsh-tavern:presets", title: (globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设"), order: 4, single: true, component: function (props) { return React.createElement(TavernPresetHubTab, { scope: props.scope, tab: props.tab, visible: props.visible, appendMention: function (kind, path, label) { appendMention(props.scope.sessionId, kind, path, label); } }); } });
					return function () { if (typeof dispose === "function") dispose(); };
				}, "dsh-tavern: preset library");
			}
			return Object.freeze({ register: register, Tab: ExternalPresetLibraryTab });
			}
			const presetLibraryFeature = createExternalPresetAndBypassPlanFeatureModule();
