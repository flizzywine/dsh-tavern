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
				const importInput = React.useRef(null);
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
				function dropZone(phase, beforeEntryKey = "") {
					return h("div", { className: "dsh-tavern-preset-drop", "data-drop-phase": phase, "data-drop-before": beforeEntryKey, ...presetDropHandlers(phase, beforeEntryKey) });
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
				const inCardMode = catalog.sessionMode === "card";
				function entryRow(entry) {
					const groups = presetGroups;
					const phase = ["front", "middle", "back"].find(phase => groups[phase].some(item => item.entryKey === entry.entryKey));
					const index = phase ? groups[phase].findIndex(item => item.entryKey === entry.entryKey) : -1;
					const handle = phase ? h("button", { type: "button", className: "dsh-tavern-preset-drag", disabled: busy, draggable: !busy, "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.ac4ea1f6", { p0: entry.name }) : ("拖动条目：" + entry.name)), title: (globalThis.__dshTavernT?.("presetLibrary.012d9b11") ?? "拖动排序或移到其他分段"),
						onClick: event => { event.preventDefault(); event.stopPropagation(); },
						onDragStart: event => { event.stopPropagation(); dragEntry.current = entry.entryKey; event.dataTransfer.setData("text/plain", entry.entryKey); event.dataTransfer.effectAllowed = "move"; setDragging(true); },
						onDragEnd: event => { event.stopPropagation(); dragEntry.current = null; setDragging(false); event.currentTarget.closest(".dsh-tavern-presets")?.querySelectorAll(".is-drop-target").forEach(node => node.classList.remove("is-drop-target")); }
					}, "⠿") : null;
					const draft = entryDraft(entry); const editable = entry.marker !== true && entry.edit && entry.edit.promptPath; const toggleable = entry.marker !== true && entry.edit && Array.isArray(entry.edit.enabledPaths) && entry.edit.enabledPaths.length > 0; const dirty = JSON.stringify(draft) !== JSON.stringify(entryValue(entry));
					const state = toggleable ? h("button", { type: "button", role: "switch", className: "dsh-tavern-prompt-state is-toggle " + (entry.enabled ? "on" : "off"), disabled: busy, title: entry.enabled ? (globalThis.__dshTavernT?.("presetLibrary.e6b51b43") ?? "点击停用此条目") : (globalThis.__dshTavernT?.("presetLibrary.55e34408") ?? "点击启用此条目"), "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.5864d27c", { p0: entry.name }) : (entry.name + "启用状态")), "aria-checked": entry.enabled === true, onClick: function (event) { event.preventDefault(); event.stopPropagation(); togglePresetEntry(entry); } }) : h("span", { className: "dsh-tavern-prompt-state " + (entry.enabled ? "on" : "off"), title: (globalThis.__dshTavernT?.("presetLibrary.0b6b8c76") ?? "系统占位状态只读") }, entry.enabled ? (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用") : (globalThis.__dshTavernT?.("common.d989e551") ?? "停用"));
					const rowKey = "entry:" + entry.entryKey;
					return h("details", { key: entry.entryKey, className: "dsh-tavern-prompt-row role-" + String(entry.role || "system"), ...rowToggle(rowKey), ...(phase ? presetDropHandlers(phase, entry.entryKey) : {}) },
						h("summary", { className: "dsh-tavern-prompt-head dsh-tavern-preset-entry-head" + (phase ? " has-drag" : "") }, handle, h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, entry.name), h("span", null, String(entry.content || "").slice(0, 400).replace(/\s+/g, " ").trim() || (entry.marker ? (globalThis.__dshTavernT?.("presetLibrary.6ffce629") ?? "系统占位") : (globalThis.__dshTavernT?.("presetLibrary.9f1f04ea") ?? "空条目")))), state),
						!openRows.has(rowKey) ? null : editable ? h("div", { className: "dsh-tavern-prompt-editor" },
							phase ? h("div", { className: "dsh-tavern-prompt-editor-actions" },
								h("label", null, (globalThis.__dshTavernT?.("presetLibrary.ac9d34fd") ?? "移动到"), h("select", { value: phase, disabled: busy, "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.158693ef", { p0: entry.name }) : (entry.name + "所在分段")), onChange: event => movePresetEntry(entry.entryKey, event.target.value) }, h("option", { value: "front" }, (globalThis.__dshTavernT?.("presetLibrary.c3bfc086") ?? "前段")), h("option", { value: "middle" }, (globalThis.__dshTavernT?.("presetLibrary.10b8b0e6") ?? "中段")), h("option", { value: "back" }, (globalThis.__dshTavernT?.("presetLibrary.d128308d") ?? "后段")))),
								h("button", { disabled: busy || index === 0, onClick: () => movePresetEntry(entry.entryKey, phase, groups[phase][index - 1].entryKey) }, (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移")),
								h("button", { disabled: busy || index === groups[phase].length - 1, onClick: () => movePresetEntry(entry.entryKey, phase, groups[phase][index + 2]?.entryKey || "") }, (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移"))) : null,
							h("label", { className: "dsh-tavern-prompt-editor-field" }, (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"), h("input", { type: "text", value: draft.name, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { name: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-field" }, (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"), h("select", { value: draft.role, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { role: event.target.value }); } }, h("option", { value: "system" }, "system"), h("option", { value: "user" }, "user"), h("option", { value: "assistant" }, "assistant"))),
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("common.163aec91") ?? "内容"), h("textarea", { value: draft.content, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { content: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-toggle" }, h("input", { type: "checkbox", checked: draft.enabled, disabled: busy, onChange: function (event) { updateEntryDraft(entry, { enabled: event.target.checked }); } }), (globalThis.__dshTavernT?.("presetLibrary.bf9c712b") ?? "启用此条目")),
							h("div", { className: "dsh-tavern-prompt-editor-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy || !dirty, onClick: function () { savePresetEntry(entry); } }, (globalThis.__dshTavernT?.("presetLibrary.94f0c2d7") ?? "保存此条目"))))
						: h("div", null, h("div", { className: "dsh-tavern-extension-note" }, (globalThis.__dshTavernT?.("presetLibrary.08a335a8") ?? "这是由兼容运行时填充的系统占位，不能在这里编辑。")), h("pre", { className: "dsh-tavern-prompt-content" }, entry.content || (globalThis.__dshTavernT?.("presetLibrary.0bc2249a") ?? "[由运行时提供的占位]"))));
				}
				function regexRow(script) {
					const draft = regexDraft(script); const dirty = JSON.stringify(draft) !== JSON.stringify(regexValue(script));
					const state = h("button", { type: "button", role: "switch", className: "dsh-tavern-prompt-state is-toggle " + (script.enabled ? "on" : "off"), disabled: busy, title: script.enabled ? (globalThis.__dshTavernT?.("presetLibrary.a83e623d") ?? "点击停用此正则") : (globalThis.__dshTavernT?.("presetLibrary.d49df6f6") ?? "点击启用此正则"), "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.5864d27c", { p0: script.name }) : (script.name + "启用状态")), "aria-checked": script.enabled === true, onClick: function (event) { event.preventDefault(); event.stopPropagation(); togglePresetRegex(script); } });
					const rowKey = "regex:" + script.regexKey;
					return h("details", { key: script.regexKey, className: "dsh-tavern-prompt-row role-regex", ...rowToggle(rowKey) },
						h("summary", { className: "dsh-tavern-prompt-head dsh-tavern-preset-regex-head" }, h("span", { className: "dsh-tavern-prompt-role" }, "REGEX"), h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, script.name), h("span", null, script.findRegex || (globalThis.__dshTavernT?.("common.eda73729") ?? "空查找规则"))), state),
						!openRows.has(rowKey) ? null : h("div", { className: "dsh-tavern-prompt-editor" },
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"), h("input", { type: "text", value: draft.name, disabled: busy, onChange: function (event) { updateRegexDraft(script, { name: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("presetLibrary.0432ca2c") ?? "查找规则"), h("textarea", { value: draft.findRegex, disabled: busy, onChange: function (event) { updateRegexDraft(script, { findRegex: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("common.f56aff4f") ?? "替换内容"), h("textarea", { value: draft.replaceString, disabled: busy, onChange: function (event) { updateRegexDraft(script, { replaceString: event.target.value }); } })),
							h("label", { className: "dsh-tavern-prompt-editor-toggle" }, h("input", { type: "checkbox", checked: draft.enabled, disabled: busy, onChange: function (event) { updateRegexDraft(script, { enabled: event.target.checked }); } }), (globalThis.__dshTavernT?.("presetLibrary.e7c4100d") ?? "启用此正则")),
							h("div", { className: "dsh-tavern-prompt-editor-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy || !dirty, onClick: function () { savePresetRegex(script); } }, (globalThis.__dshTavernT?.("presetLibrary.9f9bb20f") ?? "保存此正则")))));
				}
				function phaseSection(phase, title, description, entries) {
					return h("section", { className: "dsh-tavern-preset-phase phase-" + phase, "aria-label": title, ...presetDropHandlers(phase) },
						h("div", { className: "dsh-tavern-preset-phase-head" }, h("div", null, h("div", { className: "dsh-tavern-preset-phase-title" }, title), h("div", { className: "dsh-tavern-preset-phase-description" }, description)), h("span", { className: "dsh-tavern-preset-phase-count" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bdf9c08e", { p0: entries.length }) : (entries.length + " 项")))),
						entries.map(entry => h(React.Fragment, { key: entry.entryKey }, dropZone(phase, entry.entryKey), entryRow(entry))), dropZone(phase), entries.length ? null : h("div", { className: "dsh-tavern-preset-phase-empty" }, (globalThis.__dshTavernT?.("presetLibrary.09410215") ?? "此段暂无提示词，可将条目拖到这里")));
				}
				const ModernPresetLibrary = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.PresetHub?.PresetLibraryUi;
				if (ModernPresetLibrary) return h(ModernPresetLibrary, {
					catalog, preset, detailPath, busy, error, groups: presetGroups, newEntry, dragging, dragEntry, setDragging,
					openRows, rowToggle, presetDropHandlers, entryValue, regexValue, entryDraft, regexDraft,
					updateEntryDraft, updateRegexDraft, movePresetEntry, togglePresetEntry, togglePresetRegex,
					savePresetEntry, savePresetRegex, openNewEntry, closeNewEntry, patchNewEntry, createNewEntry,
					importFile, selectPreset, loadPreset, rename, exportFile, remove, appendMention: props.appendMention,
					back: function () { setDetailPath(""); setPreset(null); }
				});
				if (preset && preset.path === detailPath) {
					const entryGroups = presetGroups;
					return h("div", { className: "dsh-tavern-presets" + (dragging ? " is-dragging" : "") },
					h("div", { className: "dsh-tavern-status-head" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { setDetailPath(""); setPreset(null); } }, (globalThis.__dshTavernT?.("presetLibrary.d434b982") ?? "← 返回酒馆预设库")), h("div", { className: "dsh-tavern-status-title" }, preset.title)),
					h("div", { className: "dsh-tavern-preset-detail" }, error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null,
						h("div", { className: "dsh-tavern-preset-summary" }, h("b", null, (globalThis.__dshTavernT?.("presetLibrary.1269285e") ?? "编辑前／中／后三段预设")), h("p", null, (globalThis.__dshTavernT?.("presetLibrary.5f0cdcae") ?? "前、中、后表示这些内容放在提示词的什么位置。点击条目就能修改；拖动左侧手柄可调整顺序或跨段移动，松开后自动保存。")), h("p", null, (globalThis.__dshTavernT?.("presetLibrary.ec614608") ?? "保存后可在“本局设置”中选择预设，让已保存的提示词和正则从下一轮生效；这会使提示词缓存失效。")), h("p", null, (globalThis.__dshTavernT?.("presetLibrary.2541441e") ?? "预设会影响游玩时的正文生成。DSH 和酒馆的工作方式不同，同一份预设不一定有同样的效果。")), h("p", null, (globalThis.__dshTavernT?.("presetLibrary.427bb0e0") ?? "在卡片模式里引用预设，只是让 Agent 帮你查看或修改它；负责后台工作的 Agent 默认不使用这些预设，如需附加可在“本局设置 → 功能”开启“后台任务附加预设”。"))),
						h("div", { className: "dsh-tavern-preset-detail-actions" }, h("button", { className: "dsh-tavern-btn primary", disabled: busy, onClick: openNewEntry }, (globalThis.__dshTavernT?.("presetLibrary.65f2e5d1") ?? "新建条目")), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { exportFile(preset); } }, (globalThis.__dshTavernT?.("common.18889679") ?? "导出")), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { rename(preset); } }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")), h("button", { className: "dsh-tavern-btn danger", disabled: busy, onClick: function () { remove(preset); } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))),
						h("div", { className: "dsh-tavern-preset-section-title" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.7d4d551b", { p0: (preset.entries || []).length }) : ("提示词三段 · " + (preset.entries || []).length + " 个源条目"))),
						phaseSection("front", (globalThis.__dshTavernT?.("presetLibrary.c3bfc086") ?? "前段"), (globalThis.__dshTavernT?.("presetLibrary.086a9e5b") ?? "放在系统提示词的开头，在 DSH 自带说明和聊天历史之前。适合写模型身份、世界背景和通用规则。"), entryGroups.front),
						phaseSection("middle", (globalThis.__dshTavernT?.("presetLibrary.10b8b0e6") ?? "中段"), (globalThis.__dshTavernT?.("presetLibrary.4058f878") ?? "放进每轮的任务说明里，和这一轮的写作要求一起发给模型。适合写需要每轮提醒的叙事和文风要求。"), entryGroups.middle),
						phaseSection("back", (globalThis.__dshTavernT?.("presetLibrary.d128308d") ?? "后段"), (globalThis.__dshTavernT?.("presetLibrary.f8097808") ?? "放在发给模型的内容最末尾，在本轮输入和任务说明之后。适合最后再强调输出格式、篇幅等要求。"), entryGroups.back),
						entryGroups.unassigned.length ? h("details", { className: "dsh-tavern-preset-unassigned" }, h("summary", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.626d944d", { p0: entryGroups.unassigned.length }) : ("未进入三段 · " + entryGroups.unassigned.length + " 项"))), h("p", null, (globalThis.__dshTavernT?.("presetLibrary.77e1a52e") ?? "这些条目是人物卡、聊天历史等内容的占位，或没有排进预设的发送顺序，不会作为预设文字发给模型。")), entryGroups.unassigned.map(entryRow)) : null,
						h("div", { className: "dsh-tavern-preset-section-title" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.4a8c040e", { p0: (preset.extractableRegexScripts || []).length }) : ("正则脚本 · " + (preset.extractableRegexScripts || []).length))), (preset.extractableRegexScripts || []).map(regexRow)),
						newEntry ? h(LargeModal, { open: true, title: (globalThis.__dshTavernT?.("presetLibrary.7f5f1a8c") ?? "在预设中新建条目（默认中段）"), className: "dsh-tavern-new-entry-modal", onClose: closeNewEntry },
							h("form", { className: "dsh-tavern-new-entry-form", onSubmit: function (event) { event.preventDefault(); void createNewEntry(); } },
								h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("presetLibrary.8a4b1a41") ?? "目标预设"),
									h("select", { value: newEntry.targetPath, disabled: newEntry.busy, onChange: function (event) { patchNewEntry({ targetPath: event.target.value }); } },
										catalog.presets.filter(function (item) { return item.valid === true && item.recognized === true; }).map(function (item) { return h("option", { key: item.path, value: item.path }, item.title); }))),
								h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("presetLibrary.4d1b0a2f") ?? "条目标题"),
									h("input", { type: "text", value: newEntry.name, maxLength: 200, placeholder: (globalThis.__dshTavernT?.("presetLibrary.8c3c6f20") ?? "例如：世界书召回规则"), disabled: newEntry.busy, autoFocus: true, onChange: function (event) { patchNewEntry({ name: event.target.value }); } })),
								h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("presetLibrary.7e1e5f42") ?? "角色"),
									h("select", { value: newEntry.role, disabled: newEntry.busy, onChange: function (event) { patchNewEntry({ role: event.target.value }); } },
										h("option", { value: "system" }, (globalThis.__dshTavernT?.("presetLibrary.1e2d2b4a") ?? "system（系统指令）")),
										h("option", { value: "user" }, (globalThis.__dshTavernT?.("presetLibrary.9b0d0e31") ?? "user（用户）")),
										h("option", { value: "assistant" }, (globalThis.__dshTavernT?.("presetLibrary.6f0c4d1e") ?? "assistant（助手）")))),
								h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("presetLibrary.5d2f0a77") ?? "条目内容（作为深度注入放入中段）"),
									h("textarea", { value: newEntry.content, disabled: newEntry.busy, placeholder: (globalThis.__dshTavernT?.("presetLibrary.0f5e7c19") ?? "写入要在中段注入的提示词……"), onChange: function (event) { patchNewEntry({ content: event.target.value }); } })),
								newEntry.error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, newEntry.error) : null,
								h("div", { className: "dsh-tavern-preset-detail-actions" },
									h("button", { type: "button", className: "dsh-tavern-btn", disabled: newEntry.busy, onClick: closeNewEntry }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
									h("button", { type: "submit", className: "dsh-tavern-btn primary", disabled: newEntry.busy }, newEntry.busy ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("presetLibrary.65f2e5d1") ?? "新建条目"))))) : null);
				}
				// Same source as the dropdown options: the button edits exactly what is selected there.
				const editablePreset = catalog.activePresetPath ? catalog.presets.find(function (item) { return item.path === catalog.activePresetPath && item.valid === true && item.recognized === true; }) || null : null;
				return h("div", { className: "dsh-tavern-presets" },
					h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("presetLibrary.62edb1ba") ?? "酒馆预设库")), h("div", { className: "dsh-tavern-question-sub" }, (globalThis.__dshTavernT?.("presetLibrary.21f966ed") ?? "导入、选择和修改酒馆预设")), h("button", { className: "dsh-tavern-btn primary", disabled: busy, onClick: function () { importInput.current && importInput.current.click(); } }, (globalThis.__dshTavernT?.("presetLibrary.02e07ac3") ?? "导入酒馆预设")), h("input", { ref: importInput, type: "file", accept: ".json,application/json", style: { display: "none" }, onChange: function (event) { const file = event.target.files && event.target.files[0]; importFile(file); event.target.value = ""; } })),
					h("div", { className: "dsh-tavern-preset-list" }, error ? h("div", { className: "dsh-tavern-dock-error" }, error) : null,
						h("div", { className: "dsh-tavern-preset-selector" }, h("span", { className: "dsh-tavern-preset-selector-label" }, (globalThis.__dshTavernT?.("common.e764fd0e") ?? "新游戏默认预设")),
							h("div", { className: "dsh-tavern-preset-selector-controls" },
								h("select", { value: catalog.activePresetPath, disabled: busy, "aria-label": (globalThis.__dshTavernT?.("common.e764fd0e") ?? "新游戏默认预设"), onChange: function (event) { selectPreset(event.target.value); } }, h("option", { value: "" }, (globalThis.__dshTavernT?.("common.3ff56450") ?? "不使用酒馆预设（默认）")), catalog.presets.filter(function (item) { return item.valid === true && item.recognized === true; }).map(function (item) { return h("option", { key: item.path, value: item.path }, item.title); })),
								h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || !editablePreset, title: editablePreset ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.8544a166", { p0: editablePreset.title }) : ("打开“" + editablePreset.title + "”，修改它的提示词和正则")) : (globalThis.__dshTavernT?.("presetLibrary.bf2d35af") ?? "先选择一个酒馆预设，再编辑它"), onClick: function () { if (editablePreset) loadPreset(editablePreset.path); } }, (globalThis.__dshTavernT?.("presetLibrary.01d92624") ?? "编辑当前预设")))),
						h("details", { className: "dsh-tavern-preset-summary dsh-tavern-external-preset-notice dsh-tavern-help" },
						h("summary", null, h("strong", null, catalog.activePresetPath ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.c8c73610", { p0: catalog.activePresetTitle }) : ("当前预设：" + catalog.activePresetTitle)) : (globalThis.__dshTavernT?.("presetLibrary.40f8fe5b") ?? "当前使用内置设置")), h("span", null, (globalThis.__dshTavernT?.("presetLibrary.15683f6c") ?? "使用说明"))),
						h("p", { className: "dsh-tavern-preset-warning" }, h("strong", null, (globalThis.__dshTavernT?.("presetLibrary.925d2cfb") ?? "使用建议：")), (globalThis.__dshTavernT?.("presetLibrary.d3dbb452") ?? "一般用内置设置就够了。想改文风或写法，可以在卡片模式里让 Agent 修改人物卡，也可以在游玩时用 Guide 告诉它你的要求。酒馆预设也会影响模型怎么写，使用前先看看里面写了什么。")),
						h("p", null, (globalThis.__dshTavernT?.("presetLibrary.dabd4d12") ?? "酒馆的预设可以导入使用，但 DSH 和酒馆的工作方式不同，用起来不一定是原来的效果。使用酒馆预设可能大幅增加思考时间和游玩延迟，请留意。")), h("p", null, (globalThis.__dshTavernT?.("presetLibrary.a906be87") ?? "每局游戏默认保留开局时的预设。可在这里临时切换当前游戏的预设，或在编辑后应用最新配置；会提示缓存失效，并保留对话和变量。")),
						h("p", null, (globalThis.__dshTavernT?.("presetLibrary.557e5955") ?? "预设分成前、中、后三段，区别是放进提示词的位置：")),
						h("p", null, h("strong", null, (globalThis.__dshTavernT?.("presetLibrary.29d617cf") ?? "前段：")), (globalThis.__dshTavernT?.("presetLibrary.1f0b6baf") ?? "放在系统提示词开头，先告诉模型它是谁、故事背景是什么、要遵守哪些通用规则。")),
						h("p", null, h("strong", null, (globalThis.__dshTavernT?.("presetLibrary.0ebdece5") ?? "中段：")), (globalThis.__dshTavernT?.("presetLibrary.f14496fd") ?? "放进每轮的任务说明，提醒模型这一轮该怎么写，比如叙事方式和文风。")),
						h("p", null, h("strong", null, (globalThis.__dshTavernT?.("presetLibrary.8c81f0b6") ?? "后段：")), (globalThis.__dshTavernT?.("presetLibrary.8c3a3d6f") ?? "放在本轮发给模型的内容最末尾，最后再强调输出格式、篇幅等要求。"))),
					catalog.presets.length ? catalog.presets.map(function (item) {
						return h("div", { key: item.path, className: "dsh-tavern-preset-row" },
								h("div", { className: "dsh-tavern-preset-row-head" }, h("button", { className: "dsh-tavern-preset-row-main", disabled: busy, title: (globalThis.__dshTavernT?.("presetLibrary.41127268") ?? "查看并编辑预设"), onClick: function () { loadPreset(item.path); } }, h("b", null, item.title), h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetLibrary.8230ab35", { p0: Number(item.phaseCounts && item.phaseCounts.front || 0), p1: Number(item.phaseCounts && item.phaseCounts.middle || 0), p2: Number(item.phaseCounts && item.phaseCounts.back || 0), p3: item.regexCount }) : ("前 " + Number(item.phaseCounts && item.phaseCounts.front || 0) + " · 中 " + Number(item.phaseCounts && item.phaseCounts.middle || 0) + " · 后 " + Number(item.phaseCounts && item.phaseCounts.back || 0) + " · 正则 " + item.regexCount))))),
							h("div", { className: "dsh-tavern-preset-row-actions" }, h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: function () { loadPreset(item.path); } }, (globalThis.__dshTavernT?.("presetLibrary.00cc9e09") ?? "打开预设 ›")), inCardMode ? h("button", { className: "dsh-tavern-resource-at", disabled: busy, onClick: function () { props.appendMention("preset", item.path, item.title); } }, (globalThis.__dshTavernT?.("common.93c71c2e") ?? "在对话中引用")) : null)
						);
					}) : h(EmptyState, { noun: (globalThis.__dshTavernT?.("presetLibrary.7d6672f6") ?? "外部预设") })));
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
