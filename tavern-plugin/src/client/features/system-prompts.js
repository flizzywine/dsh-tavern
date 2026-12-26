		function SystemPromptSidebarTab(props) {
            const askConfirm = useTavernConfirm();
			const h = React.createElement;
			const [state, setState] = React.useState({ loading: true, busy: false, prompts: [], promptSets: { activeId: "", sets: [] }, systemAppendEnabled: false, drafts: {}, error: "", notice: "" });
			function accept(result, notice, name) {
				const value = result && result.systemPrompts || {};
				setState(function (current) {
                        const drafts = name ? Object.assign({}, current.drafts) : {};
                        if (name) delete drafts[name];
                        return { loading: false, busy: false, prompts: Array.isArray(value.prompts) ? value.prompts : [], promptSets: value.promptSets && Array.isArray(value.promptSets.sets) ? value.promptSets : { activeId: "", sets: [] }, systemAppendEnabled: value.systemAppendEnabled === true, drafts: drafts, error: "", notice: notice || "" };
                    });
			}
			async function load() {
				try { accept(await rpc("getSystemPrompts"), ""); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { loading: false, error: String(error && error.message || error) }); }); }
			}
			React.useEffect(function () { void load(); }, []);
			function draft(item) { return Object.prototype.hasOwnProperty.call(state.drafts, item.name) ? state.drafts[item.name] : String(item.text || ""); }
			function edit(name, value) { setState(function (current) { return Object.assign({}, current, { drafts: Object.assign({}, current.drafts, { [name]: value }), error: "", notice: "" }); }); }
			async function toggleSystemAppend(enabled) {
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try {
					const result = await rpc("updateTavernSettings", { patch: { systemAppendEnabled: enabled } });
					setState(function (current) { return Object.assign({}, current, { busy: false, systemAppendEnabled: result.settings.systemAppendEnabled === true, notice: enabled ? (globalThis.__dshTavernT?.("systemPrompts.0588fd6e") ?? "已开启，将从下一次请求开始生效。") : (globalThis.__dshTavernT?.("systemPrompts.fd1fa579") ?? "已关闭，已保存的内容仍然保留。") }); });
				} catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}

			async function save(item) {
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("updateSystemPrompt", { name: item.name, text: draft(item) }), item.name === "system-append" && !state.systemAppendEnabled ? (globalThis.__dshTavernT?.("systemPrompts.b5b0e0f2") ?? "内容已保存，开启开关后生效。") : (globalThis.__dshTavernT?.("systemPrompts.a202f749") ?? "已保存，将从下一次相关调用开始生效。"), item.name); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function restore(item) {
				if (!item.customized) { edit(item.name, String(item.text || "")); return; }
				if (!await askConfirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("systemPrompts.9ca8df4a", { p0: item.label }) : ("恢复“" + item.label + "”的系统默认内容？")))) return;
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("updateSystemPrompt", { name: item.name, text: null }), (globalThis.__dshTavernT?.("systemPrompts.a6f2171c") ?? "已恢复该项默认内容。"), item.name); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function restoreAll() {
				if (!await askConfirm((globalThis.__dshTavernT?.("systemPrompts.c9ca5d91") ?? "把当前方案的全部系统提示词恢复为默认内容？此操作会清除该方案的全部自定义修改。"))) return;
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("resetSystemPrompts"), (globalThis.__dshTavernT?.("systemPrompts.5cf43200") ?? "全部系统提示词已恢复默认。")); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function exportSet() {
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { saveTavernExport(await rpc("exportSettingsBundle", { include: { systemPrompts: true } })); setState(function (current) { return Object.assign({}, current, { busy: false, notice: (globalThis.__dshTavernT?.("systemPrompts.378b171f") ?? "已导出当前方案。") }); }); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			async function manageSet(action, id) {
				const active = state.promptSets.sets.find(function (item) { return item.active; });
				let name;
				if (action === "create" || action === "duplicate" || action === "rename") {
					name = await askTavernText({ title: action === "rename" ? (globalThis.__dshTavernT?.("systemPrompts.54d3ee18") ?? "重命名方案") : (globalThis.__dshTavernT?.("systemPrompts.9a2081aa") ?? "新方案名称"), initialValue: action === "rename" ? (active && active.name || "") : action === "duplicate" ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dff07ba5", { p0: active && active.name || "" }) : ((active && active.name || "") + " 副本")) : "", maxLength: 80 });
					if (!name) return;
				}
				if (action === "delete" && !await askConfirm((globalThis.__dshTavernT?.("systemPrompts.d6c0a372") ?? "删除后切换到另一个方案，此操作不能撤销。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("systemPrompts.b18d7149", { p0: (state.promptSets.sets.find(function (item) { return item.id === id; }) || {}).name }) : ("删除方案“" + (state.promptSets.sets.find(function (item) { return item.id === id; }) || {}).name + "”？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "prompt-set" })) return;
				if (action === "select" && Object.keys(state.drafts).length > 0 && !await askConfirm((globalThis.__dshTavernT?.("systemPrompts.f6503d3b") ?? "切换方案会丢弃未保存的修改，是否继续？"))) return;
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try { accept(await rpc("manageSystemPromptSet", { action: action, id: id, name: name }), action === "select" ? (globalThis.__dshTavernT?.("systemPrompts.057e7d69") ?? "已切换方案，将从下一次请求开始生效。") : action === "delete" ? (globalThis.__dshTavernT?.("systemPrompts.2664b593") ?? "方案已删除，已切换到其他方案。") : action === "rename" ? (globalThis.__dshTavernT?.("common.231733f9") ?? "已重命名。") : (globalThis.__dshTavernT?.("systemPrompts.55aef803") ?? "已新建方案并切换使用。")); }
				catch (error) { setState(function (current) { return Object.assign({}, current, { busy: false, error: String(error && error.message || error) }); }); }
			}
			return h(tavernModernUi.workbenches.PresetHub.SystemPromptsUi, { onBack: props?.onBack, state, draft, edit, save, restore, restoreAll, toggleSystemAppend, manageSet, exportSet });
		}
