// The legacy controllers keep all state and RPCs; the optional UI owns presentation.
function renderDecisionControlsUi(name, children) {
    const controls = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.SettingsControls;
    const View = controls && controls[name];
    return typeof View === "function" ? React.createElement(View, { switchType: typeof Switch === "function" ? Switch : undefined }, children) : children;
}

// Decision models: the connections (provider, model, endpoint, key) and the default decision model are managed by the
// host here, independent of which plugins are mounted. A plugin only picks, through DecisionModelField, whether its use
// follows the default or one saved connection; it never handles addresses or credentials.
function DecisionEditor({askConfirm, buttonClassName = "dsh-tavern-btn"}) {
	const h = React.createElement;
	const [view, setView] = React.useState(null), [draft, setDraft] = React.useState(null);
	const [busy, setBusy] = React.useState(false), [notice, setNotice] = React.useState(""), [failure, setFailure] = React.useState("");
	const [secret,setSecret] = React.useState("");
	const read = () => rpc("getNarrativeDamperSettings", {catalog:true});
	React.useEffect(() => {
		let active = true;
		read().then(result => { if (active) setView(result); }, error => { if (active) setFailure(error.message); });
		return () => { active = false; };
	}, []);
	if (!view) return renderDecisionControlsUi("DecisionEditorUi", h("span", {role:failure ? "alert" : "status"}, failure || "正在读取决策模型…"));
	const {connections, providers, config} = view;
	const provider = draft?.provider || config.provider;
	const saved = connections.find(row => row.provider === provider);
	const preset = providers[provider];
	const route = draft || saved;
	const name = id => decisionProviderName(providers,id);
	const edit = (id, data) => {
		const row = data || connections.find(item => item.provider === id) || providers[id];
		setDraft({provider:id,model:row.model,baseUrl:row.baseUrl || ""});
		setFailure(""); setNotice("");
	};
	async function run(action) {
		setBusy(true); setFailure(""); setNotice("");
		try { setNotice(await action()); }
		catch (error) { setFailure(error.message); }
		finally { setBusy(false); }
	}
	async function refresh() {
		setView(await read());
		window.dispatchEvent(new CustomEvent("dsh-tavern-settings-changed"));
		return "已保存";
	}
	function save() {
		return run(async () => {
			const value = secret.trim();
			if (!route.model.trim()) throw new Error("请填写决策模型名称");
			if (provider.endsWith("-compatible") && !route.baseUrl.trim()) throw new Error("请填写自定义接口地址");
			const decisionConnection = {provider,model:route.model.trim(),baseUrl:route.baseUrl.trim()};
			await rpc("updateTavernSettings", {patch:{decisionConnection}});
			if (value) {
				await rpc("setNarrativeDamperKey", {provider,value});
				setSecret("");
			}
			setDraft(decisionConnection);
			return refresh();
		});
	}
	const test = () => run(async () => {
		const {model,keyName,baseUrl} = saved;
		const result = await rpc("testNarrativeDamperConnection",{config:{provider,model,keyName,baseUrl}});
		if (!result.ok) throw new Error(result.error?.message || "连接失败");
		return "连接正常 · " + result.latencyMs + " 毫秒";
	});
	const clear = () => run(async () => {
		if (!await askConfirm("使用这条连接的决策用途都会受影响。",{title:"清除 API Key？",confirmText:"清除",danger:true})) return "";
		await rpc("setNarrativeDamperKey",{provider,value:null});
		return refresh();
	});
	const field = (label, props) => h(InlineField,{setting:true,label,disabled:busy,...props});
	const button = (text,onClick,disabled) => h("button",{type:"button",className:buttonClassName,disabled:busy || disabled,onClick},text);
	return renderDecisionControlsUi("DecisionEditorUi", h("div", {className:"dsh-decision-models"},
		h(DecisionModelMenu,{view,slotId:"decision",busy,onCommit:selection=>run(async()=>{
			await saveDecisionSelection(rpc,"decision",selection);
			return refresh();
		})}),
		h("strong",null,"模型与连接"),
		h(InlineGrid,{label:"决策连接",columns:1},
			field("服务提供方",{kind:"menu",value:provider,options:Object.keys(providers).map(value=>({value,label:name(value)})),onCommit:id=>{setSecret("");edit(id);}}),
			field("模型名称",{key:provider,kind:"text",value:route.model,placeholder:preset.model,onCommit:model=>edit(provider,{...route,model})}),
			h(InlineRow,{label:"模型能力"},[preset.capabilities.noul && "概率判断",preset.capabilities.choice && "选项判断",preset.capabilities.score && "评分"].filter(Boolean).join("、")),
			provider.endsWith("-compatible") && field("接口地址",{key:provider+"-url",kind:"text",value:route.baseUrl,placeholder:"https://example.com",onCommit:baseUrl=>edit(provider,{...route,baseUrl})}),
			field("API Key",{key:provider+"-key",kind:"text",secret:true,value:secret,onCommit:setSecret,maxLength:4096,
				placeholder:saved?.credential.configured ? "已配置 · 留空不更改" : "密钥或环境变量名"})),
		provider.endsWith("-compatible") && saved?.endpointUrl && h("small",null,"POST " + saved.endpointUrl),
		h("div",{className:"dsh-decision-actions"},button("保存连接",save),button("测试连接",test,!!secret || !saved || route.model !== saved.model || route.baseUrl !== saved.baseUrl),
			saved?.credential.source === "stored" && button("清除密钥",clear),
			failure ? h("span",{role:"alert"},failure) : h("span",{role:"status"},busy ? "处理中…" : notice))));
}

// 设置 › 模型 › 决策模型: a heading of the same rank as the host's 模型, under 添加模型提供商 through the host's own
// settings.models.footer slot. The connections are not tied to any one plugin, so they live on the models page.
function DecisionModelsSection() {
	const askConfirm = useTavernConfirm();
	return renderDecisionControlsUi("DecisionModelsSectionUi", React.createElement("section", {className:"dsh-decision-sec", "aria-labelledby":"dsh-decision-title"},
		React.createElement("h2", {id:"dsh-decision-title", className:"dsh-decision-title"}, "决策模型"),
		React.createElement(DecisionEditor, {askConfirm})));
}

function decisionProviderName(providers,id) {
	return ({gemini:"Google Gemini",jev:"Typesafe JEV",openai:"OpenAI"})[providers[id].protocol] + (id.endsWith("-compatible") ? " 兼容接口" : "");
}

function saveDecisionSelection(call,slotId,selection) {
	return call("updateTavernSettings",{patch:{modModelSelection:{modId:"dsh.core",slotId,selection}}});
}

function DecisionModelMenu({view,slotId,busy,onCommit}) {
	const {connections,providers,selections,config} = view;
	const primary = slotId === "decision";
	const options = connections.filter(row => !primary || row.endpointUrl).map(row => ({
		value:row.provider,
		label:connections.some(other => other.provider !== row.provider && other.model === row.model)
			? row.model + " · " + decisionProviderName(providers,row.provider) : row.model
	}));
	if (!primary) options.unshift({value:"",label:"跟随默认",title:config.model});
	return React.createElement(InlineField,{setting:true,label:"决策模型",kind:"menu",options,disabled:busy,
		value:primary ? config.provider : selections[slotId]?.provider || "",
		onCommit:value=>{
			const row = connections.find(item => item.provider === value);
			onCommit(row ? {provider:value,model:row.model} : null);
		}});
}

// Host-owned control: plugins only name their use, never handle addresses or credentials.
function DecisionModelField({slotId,onSaved}) {
	const [view,setView] = React.useState(null), [busy,setBusy] = React.useState(false), [error,setError] = React.useState("");
	React.useEffect(()=>{
		let active = true;
		const refresh = () => rpc("getNarrativeDamperSettings",{usage:true}).then(next=>{
			if (active) setView(next);
		},cause=>{if (active) setError(cause.message);});
		refresh();
		window.addEventListener("dsh-tavern-settings-changed",refresh);
		return ()=>{active=false;window.removeEventListener("dsh-tavern-settings-changed",refresh);};
	},[]);
	async function choose(selection) {
		setBusy(true); setError("");
		try {
			await saveDecisionSelection(rpc,slotId,selection);
			setView(current=>({...current,selections:{...current.selections,[slotId]:selection}}));
			onSaved?.();
		} catch(cause) { setError(cause.message); }
		finally { setBusy(false); }
	}
	return renderDecisionControlsUi("DecisionModelFieldUi", React.createElement(React.Fragment,null,
		view && React.createElement(DecisionModelMenu,{view,slotId,busy,onCommit:choose}),
		error && React.createElement("span",{role:"alert"},error)));
}
