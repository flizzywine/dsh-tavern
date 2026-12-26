		// 卡片工作台性格: a global library; the selected entry is the card Agent's custom
		// system text. Edits save straight back to that entry.
		function CardPersonaTab(props) {
			const askConfirm = useTavernConfirm();
			const h = React.createElement;
			const [state, setState] = React.useState({ loading: true, busy: false, activeId: "", items: [], draft: null, error: "", notice: "" });
			function accept(result, notice) {
				const value = result && result.cardPersonas || {};
				setState({ loading: false, busy: false, activeId: value.activeId || "", items: Array.isArray(value.items) ? value.items : [], draft: null, error: "", notice: notice || "" });
			}
			function fail(error) { setState(function (current) { return Object.assign({}, current, { loading: false, busy: false, error: String(error && error.message || error) }); }); }
			React.useEffect(function () { rpc("getCardPersonas").then(function (result) { accept(result, ""); }, fail); }, []);
			const active = state.items.find(function (item) { return item.id === state.activeId; }) || null;
			const text = active ? (state.draft === null ? active.text : state.draft) : "";
			const dirty = active !== null && state.draft !== null && state.draft !== active.text;
			async function manage(action, notice, extra) {
				if (dirty && action !== "save" && !await askConfirm((globalThis.__dshTavernT?.("cardPersonas.37575660") ?? "当前性格有未保存的修改，继续会丢弃这些修改。是否继续？"))) return;
				let name;
				if (action === "create" || action === "duplicate" || action === "rename") {
					name = await askTavernText({ title: action === "rename" ? (globalThis.__dshTavernT?.("cardPersonas.6f9cc7e9") ?? "重命名性格") : (globalThis.__dshTavernT?.("cardPersonas.c0873a65") ?? "新性格名称"), initialValue: action === "rename" ? active.name : action === "duplicate" ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dff07ba5", { p0: active.name }) : (active.name + " 副本")) : "", maxLength: 80 });
					if (!name) return;
				}
				if (action === "delete" && !await askConfirm((globalThis.__dshTavernT?.("cardPersonas.ee41a737") ?? "此操作不能撤销。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPersonas.d7491716", { p0: active.name }) : ("删除性格“" + active.name + "”？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "persona" })) return;
				setState(function (current) { return Object.assign({}, current, { busy: true, error: "", notice: "" }); });
				try {
					accept(await rpc("manageCardPersona", Object.assign({ action: action, id: active ? active.id : "", name: name }, extra)), notice);
					notifyTavernDataChanged(["card-personas"], "card-personas");
				} catch (error) { fail(error); }
			}
			const Editor = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.PresetHub?.CardPersonasUi;
			if (Editor) return h(Editor, { onBack: props?.onBack, state, active, text, dirty, manage, edit: value => setState(current => ({ ...current, draft: value, error: "", notice: "" })) });
			const body = state.loading ? h("div", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("cardPersonas.7a2f066a") ?? "正在读取性格…"))
				: active === null ? h("div", { className: "dsh-tavern-status-empty" }, state.items.length > 0 ? (globalThis.__dshTavernT?.("cardPersonas.c1b06f48") ?? "当前为空白：卡片 Agent 不带自定义性格。从上方选择一个性格，或新建一个。") : (globalThis.__dshTavernT?.("cardPersonas.9a2443c0") ?? "当前为空白：卡片 Agent 不带自定义性格。点击上方「新建」自建性格。"))
				: h("div", { className: "dsh-tavern-prompt-editor" },
					// the draft text area, saved by its own 「保存」.
					h("label", { className: "dsh-tavern-prompt-editor-field full" }, (globalThis.__dshTavernT?.("common.163aec91") ?? "内容"), h(TextArea, { value: text, disabled: state.busy, label: (globalThis.__dshTavernT?.("cardPersonas.d9fd6480") ?? "性格内容"), rows: 8, onChange: function (value) { setState(function (current) { return Object.assign({}, current, { draft: value, error: "", notice: "" }); }); } })),
					h("div", { className: "dsh-tavern-prompt-editor-actions" },
						h("button", { className: "dsh-tavern-btn primary", disabled: state.busy || !dirty, onClick: function () { void manage("save", (globalThis.__dshTavernT?.("cardPersonas.7372f0fd") ?? "已保存，将从下一次卡片 Agent 请求开始生效。"), { text: text }); } }, (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存"))));
			return h("div", { className: "dsh-tavern-presets" },
				h("div", { className: "dsh-tavern-status-head dsh-tavern-system-prompt-head" },
					h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("common.dd810c0e") ?? "卡片工作台性格")),
					h("div", { className: "dsh-tavern-question-sub" }, (globalThis.__dshTavernT?.("cardPersonas.31b228dd") ?? "选中的性格作为卡片 Agent 的自定义 system 指令，对所有卡片会话生效"))),
				h("div", { className: "dsh-tavern-profile-library-bar dsh-tavern-prompt-set-bar" },
					// the shared menu, as on the 预设 page's 卡片工作台性格 row.
					h(InlineField, { kind: "menu", label: (globalThis.__dshTavernT?.("common.dd810c0e") ?? "卡片工作台性格"), hideLabel: true, value: state.activeId, disabled: state.busy || state.loading,
						onCommit: function (id) { void manage("select", id ? (globalThis.__dshTavernT?.("cardPersonas.438e33a1") ?? "已切换性格，将从下一次卡片 Agent 请求开始生效。") : (globalThis.__dshTavernT?.("cardPersonas.697ddb69") ?? "已切换为空白。"), { id: id }); },
						options: [{ value: "", label: (globalThis.__dshTavernT?.("common.fc105a5a") ?? "空白（默认）") }].concat(state.items.map(function (item) { return { value: item.id, label: item.name }; })) }),
					h("button", { className: "dsh-tavern-btn", disabled: state.busy || state.loading, title: (globalThis.__dshTavernT?.("cardPersonas.6bd7a14c") ?? "新建一个空白性格"), onClick: function () { void manage("create", (globalThis.__dshTavernT?.("cardPersonas.14081b4c") ?? "已新建性格并切换使用。")); } }, (globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建")),
					h("button", { className: "dsh-tavern-btn", disabled: state.busy || active === null, title: (globalThis.__dshTavernT?.("cardPersonas.f938cea6") ?? "复制当前性格"), onClick: function () { void manage("duplicate", (globalThis.__dshTavernT?.("cardPersonas.54453aa2") ?? "已复制并切换使用。")); } }, (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")),
					h("button", { className: "dsh-tavern-btn", disabled: state.busy || active === null, onClick: function () { void manage("rename", (globalThis.__dshTavernT?.("common.231733f9") ?? "已重命名。")); } }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名")),
					h("button", { className: "dsh-tavern-btn danger", disabled: state.busy || active === null, onClick: function () { void manage("delete", (globalThis.__dshTavernT?.("cardPersonas.91326417") ?? "性格已删除，已切换为空白。")); } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))),
				h("div", { className: "dsh-tavern-preset-detail dsh-tavern-system-prompt-body" },
					state.notice ? h("div", { className: "dsh-tavern-system-prompt-status", role: "status" }, state.notice) : null,
					state.error ? h("div", { className: "dsh-tavern-dock-error", role: "alert" }, state.error) : null,
					body));
		}
