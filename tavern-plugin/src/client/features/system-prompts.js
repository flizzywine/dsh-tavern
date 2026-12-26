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
			const Editor = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.PresetHub?.SystemPromptsUi;
			if (Editor) return h(Editor, { onBack: props?.onBack, state, draft, edit, save, restore, restoreAll, toggleSystemAppend, manageSet, exportSet });
			function row(item) {
				const value = draft(item); const dirty = value !== String(item.text || "");
				const tr = s => globalThis.__dshTavernI18n?.translateText?.(s) ?? s;
				const displayLabel = tr(item.label);
				const displayDesc = tr(item.description);
				return h("details", { key: item.name, className: "dsh-tavern-prompt-row dsh-tavern-system-prompt-row role-system" },
					h("summary", { className: "dsh-tavern-prompt-head" }, h("span", { className: "dsh-tavern-prompt-title" }, h("b", null, displayLabel), h("span", null, displayDesc)), item.name === "system-append" ? h("button", { type: "button", role: "switch", className: "dsh-tavern-prompt-state is-toggle " + (state.systemAppendEnabled ? "on" : "off"), disabled: state.busy, title: state.systemAppendEnabled ? (globalThis.__dshTavernT?.("systemPrompts.7b15d488") ?? "点击关闭附加指令") : (globalThis.__dshTavernT?.("systemPrompts.8f758b7e") ?? "点击开启附加指令"), "aria-label": (globalThis.__dshTavernT?.("systemPrompts.9eb095a0") ?? "启用 system 附加指令"), "aria-checked": state.systemAppendEnabled === true, onClick: function (event) { event.preventDefault(); event.stopPropagation(); void toggleSystemAppend(!state.systemAppendEnabled); } }) : h("span", { className: "dsh-tavern-prompt-state " + (item.customized ? "on" : "off") }, item.customized ? (globalThis.__dshTavernT?.("common.c920e429") ?? "已修改") : (globalThis.__dshTavernT?.("common.c8d09cf9") ?? "默认"))),
					h("div", { className: "dsh-tavern-prompt-editor" },
						h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("common.163aec91") ?? "内容"), h("textarea", { value: value, disabled: state.busy, onChange: function (event) { edit(item.name, event.target.value); }, "aria-label": displayLabel })),
						h("div", { className: "dsh-tavern-prompt-editor-actions" }, h("button", { className: "dsh-tavern-btn", disabled: state.busy || (!item.customized && !dirty), onClick: function () { void restore(item); } }, (globalThis.__dshTavernT?.("common.a191935b") ?? "恢复默认")), h("button", { className: "dsh-tavern-btn", disabled: state.busy || !dirty || (value.trim() === "" && item.name !== "system-append"), onClick: function () { void save(item); } }, (globalThis.__dshTavernT?.("systemPrompts.08b8acf7") ?? "保存此项")))));
			}
			return h("div", { className: "dsh-tavern-presets" },
				h("div", { className: "dsh-tavern-status-head dsh-tavern-system-prompt-head" },
					h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("common.19398128") ?? "系统提示词")),
					h("div", { className: "dsh-tavern-question-sub" }, (globalThis.__dshTavernT?.("systemPrompts.dc49b131") ?? "选中的方案对所有游戏生效"))),
				h("div", { className: "dsh-tavern-profile-library-bar dsh-tavern-prompt-set-bar" },
					// the shared inline menu, not a native select.
					h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("common.1b080c86") ?? "系统提示词方案"), hideLabel: true, value: state.promptSets.activeId, disabled: state.busy, onCommit: function (value) { void manageSet("select", value); },
						options: state.promptSets.sets.map(function (item) { return { value: item.id, label: globalThis.__dshTavernI18n?.translateText?.(item.name) ?? item.name }; }) }),
					h("button", { className: "dsh-tavern-btn", disabled: state.busy, title: (globalThis.__dshTavernT?.("systemPrompts.b2491735") ?? "新建一套默认内容的方案"), onClick: function () { void manageSet("create"); } }, (globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建")),
					h("button", { className: "dsh-tavern-btn", disabled: state.busy, title: (globalThis.__dshTavernT?.("systemPrompts.a67b0d89") ?? "复制当前方案"), onClick: function () { void manageSet("duplicate"); } }, (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")),
					h("button", { className: "dsh-tavern-btn", disabled: state.busy, onClick: function () { void manageSet("rename", state.promptSets.activeId); } }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
					h("button", { className: "dsh-tavern-btn", disabled: state.busy, title: (globalThis.__dshTavernT?.("systemPrompts.577d43f6") ?? "把当前方案单独导出成一个文件"), onClick: function () { void exportSet(); } }, (globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
					h("button", { className: "dsh-tavern-btn danger", disabled: state.busy || state.promptSets.sets.length < 2, title: state.promptSets.sets.length < 2 ? (globalThis.__dshTavernT?.("systemPrompts.58bfa759") ?? "至少保留一个方案") : (globalThis.__dshTavernT?.("systemPrompts.239ada61") ?? "删除当前方案，并切换到另一个方案"), onClick: function () { void manageSet("delete", state.promptSets.activeId); } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))),
				h("div", { className: "dsh-tavern-preset-detail dsh-tavern-system-prompt-body" },
					h("div", { className: "dsh-tavern-system-prompt-warning", role: "note" }, (globalThis.__dshTavernT?.("systemPrompts.d31a387d") ?? "修改系统提示词可能导致正文生成异常、人物卡指令冲突、后台任务失败或输出格式失效。不了解其作用时请保持默认；出现问题时请恢复默认。")),
					h("div", { className: "dsh-tavern-preset-detail-actions" }, h("button", { className: "dsh-tavern-btn danger", disabled: state.busy || !state.prompts.some(function (item) { return item.customized; }), onClick: function () { void restoreAll(); } }, (globalThis.__dshTavernT?.("systemPrompts.46195d76") ?? "当前方案全部恢复默认"))),
					state.notice ? h("div", { className: "dsh-tavern-system-prompt-status", role: "status" }, state.notice) : null,
					state.error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, state.error) : null,
					state.loading ? h(PanelLoading, { shape: "fields", label: (globalThis.__dshTavernT?.("systemPrompts.880c5bcb") ?? "正在读取系统提示词…") })
						: state.prompts.map(row)));
		}
