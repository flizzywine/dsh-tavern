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
			return h(tavernModernUi.workbenches.PresetHub.CardPersonasUi, { onBack: props?.onBack, state, active, text, dirty, manage, edit: value => setState(current => ({ ...current, draft: value, error: "", notice: "" })) });
		}
