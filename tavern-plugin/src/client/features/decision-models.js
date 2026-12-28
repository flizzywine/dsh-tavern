// Decision models: the connections (provider, model, endpoint, key) and the default decision model are managed by the
// host here, independent of which plugins are mounted. A plugin only picks, through DecisionModelField, whether its use
// follows the default or one saved connection; it never handles addresses or credentials.
function DecisionModelsSection() {
	return React.createElement(tavernModernUi.settings.DecisionModelsSection);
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
	return React.createElement(tavernModernUi.TavernUiRoot, null, React.createElement(React.Fragment,null,
		view && React.createElement(DecisionModelMenu,{view,slotId,busy,onCommit:choose}),
		error && React.createElement("span",{role:"alert"},error)));
}
