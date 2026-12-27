		// Presets, prompt sets and card personas share this tab.
		function TavernPresetHubTab(props) {
			const h = React.createElement;
			const askConfirm = useTavernConfirm(props.scope && props.scope.sessionId);
			const sessionId = props.scope && props.scope.sessionId || "";
			const validSections = { preset: true, systemPrompts: true, cardPersonas: true };
			const rawSection = props.tab && props.tab.meta && typeof props.tab.meta.section === "string" ? props.tab.meta.section : "";
			const requestedSection = validSections[rawSection] ? rawSection : "";
			const [section, setSection] = React.useState(requestedSection);
			const [summary, setSummary] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [exporting, setExporting] = React.useState(null);
			const [error, setError] = React.useState("");
			const [notice, setNotice] = React.useState("");
			const [generation, setGeneration] = React.useState(0);
			React.useEffect(function () { if (requestedSection) setSection(requestedSection); }, [requestedSection, props.tab && props.tab.meta]);
			async function load() {
				try {
					const all = await Promise.all([rpc("listPresets", {}, sessionId), rpc("getSystemPrompts"), rpc("getCardPersonas")]);
					const presets = all[0] || {}; const prompts = all[1] && all[1].systemPrompts || {}; const personas = all[2] && all[2].cardPersonas || {};
					setSummary({
						presets: (presets.presets || []).filter(function (item) { return item.valid === true && item.recognized === true; }), activePresetPath: presets.activePresetPath || "",
						promptSets: prompts.promptSets || { activeId: "", sets: [] },
						personas: Array.isArray(personas.items) ? personas.items : [], activePersonaId: personas.activeId || ""
					});
					setError("");
				} catch (err) { setError(String(err && err.message || err)); }
			}
			React.useEffect(function () {
				void load();
				function onData(event) { if (tavernDataChangeAffects(event, ["presets", "system-prompts", "card-personas"], "preset-hub")) void load(); }
				window.addEventListener("dsh-tavern-data-changed", onData);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onData); };
			}, [sessionId, section]);
			async function run(task, kinds) {
				setBusy(true); setError(""); setNotice("");
				try { const message = await task(); if (kinds) notifyTavernDataChanged(kinds, "preset-hub"); await load(); if (message) setNotice(message); }
				catch (err) { setError(String(err && err.message || err)); }
				finally { setBusy(false); }
			}
			function selectPreset(path) { return run(async function () { await rpc("selectPreset", { path: path }, sessionId); return (globalThis.__dshTavernT?.("presetHub.f8619f90") ?? "新游戏默认预设已更新。"); }, ["presets"]); }
			function selectPromptSet(id) { return run(async function () { await rpc("manageSystemPromptSet", { action: "select", id: id }); return (globalThis.__dshTavernT?.("presetHub.4ff96e2d") ?? "已切换系统提示词方案，将从下一次请求开始生效。"); }, ["system-prompts"]); }
			function selectPersona(id) { return run(async function () { await rpc("manageCardPersona", { action: "select", id: id }); return id ? (globalThis.__dshTavernT?.("presetHub.93e6f69d") ?? "已切换卡片工作台性格，将从下一次卡片 Agent 请求开始生效。") : (globalThis.__dshTavernT?.("presetHub.1c8fa7cb") ?? "卡片工作台性格已切换为空白。"); }, ["card-personas"]); }
			const available = summary ? { preset: Boolean(summary.activePresetPath), systemPrompts: true } : {};
			const parts = ["preset", "systemPrompts"];
			const partNames = { preset: (globalThis.__dshTavernT?.("common.f1553bb2") ?? "酒馆预设"), systemPrompts: (globalThis.__dshTavernT?.("common.19398128") ?? "系统提示词") };
			const chosen = exporting ? parts.filter(function (part) { return exporting[part] && available[part]; }) : [];
			function beginExport() { const next = {}; parts.forEach(function (part) { next[part] = available[part] === true; }); setExporting(next); setError(""); setNotice(""); }
			function exportBundle() {
				return run(async function () {
					const include = {}; chosen.forEach(function (part) { include[part] = true; });
					saveTavernExport(await rpc("exportSettingsBundle", { include: include }));
					setExporting(null);
					return (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetHub.d5855959", { p0: chosen.map(function (part) { return partNames[part]; }).join("、") }) : ("已导出 " + chosen.map(function (part) { return partNames[part]; }).join("、") + "。"));
				});
			}
			function currentName(part) {
				if (!summary) return "";
				if (part === "preset") { const item = summary.presets.find(function (preset) { return preset.path === summary.activePresetPath; }); return item ? item.title : (globalThis.__dshTavernT?.("common.53e2db70") ?? "未选择"); }
				const item = summary.promptSets.sets.find(function (set) { return set.id === summary.promptSets.activeId; }); return item ? (globalThis.__dshTavernI18n?.translateText?.(item.name) ?? item.name) : "";
			}
			async function importBundle(file) {
				if (!file) return;
				let payload, parts = [];
				try {
					payload = await parseTextResourceFile(file);
					const value = JSON.parse(payload.text);
					if (value && value.spec === "dsh-tavern.bundle") {
						if (value.preset) parts.push((globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设"));
						if (value.systemPrompts) parts.push((globalThis.__dshTavernT?.("common.1b080c86") ?? "系统提示词方案"));
					} else if (value && value.spec === "dsh-tavern.system-prompts") parts.push((globalThis.__dshTavernT?.("common.1b080c86") ?? "系统提示词方案"));
					else if (value && Array.isArray(value.prompts)) parts.push((globalThis.__dshTavernT?.("common.f1553bb2") ?? "酒馆预设"));
				} catch (err) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("presetHub.47170b8e", { p0: String(err && err.message || err) }) : ("无法读取文件：" + String(err && err.message || err)))); return; }
				if (!parts.length) { setError((globalThis.__dshTavernT?.("presetHub.3bdce443") ?? "无法识别的文件：既不是 DSH Tavern 预设包，也不是酒馆预设或系统提示词文件")); return; }
				if (!await askConfirm((globalThis.__dshTavernT?.("presetHub.c946726d") ?? "将新增导入 ") + parts.join("、") + "。" + (globalThis.__dshTavernT?.("presetHub.349c8413") ?? "继续？"))) return;
				return run(async function () {
					const result = await rpc("importSettingsBundle", { payload: payload });
					const imported = result.imported || {}; const done = [];
					if (imported.preset) done.push((globalThis.__dshTavernT?.("presetHub.319d7739") ?? "预设“") + imported.preset.title + "”" + (imported.preset.selected ? "" : (globalThis.__dshTavernT?.("presetHub.d1446861") ?? "（不是可运行的酒馆预设，未设为默认）")));
					if (imported.systemPrompts) done.push((globalThis.__dshTavernT ? globalThis.__dshTavernT("presetHub.f8710a4b", { p0: imported.systemPrompts.name }) : ("系统提示词方案“" + imported.systemPrompts.name + "”")));
					setGeneration(function (value) { return value + 1; });
					return (globalThis.__dshTavernT ? globalThis.__dshTavernT("presetHub.a927fb8d", { p0: done.join("、") }) : ("已导入" + done.join("、") + "。"));
				}, ["presets", "system-prompts"]);
			}
			const detail = section === "preset" ? h(presetLibraryFeature.Tab, { scope: props.scope, visible: props.visible, appendMention: props.appendMention, onBack: () => setSection("") }) : section === "systemPrompts" ? h(SystemPromptSidebarTab, { onBack: () => setSection("") }) : section === "cardPersonas" ? h(CardPersonaTab, { onBack: () => setSection("") }) : null;
			return h(tavernModernUi.workbenches.PresetHub.PresetHubTabUi, { section, detail: h(React.Fragment, { key: generation }, detail), loading: h(PanelLoading, null), busy, summary, error, notice, exporting, available, chosen, partNames, currentName, setSection, setExporting, beginExport, exportBundle, importBundle, selectPreset, selectPromptSet, selectPersona });
		}

		// Shared by the 预设 tab and its detail pages: save an {name, text} export as a download.
		function saveTavernExport(result) {
			downloadTavernBlob(new Blob([result.text], { type: "application/json" }), result.name || "dsh-tavern-preset.dshpreset.json");
		}
