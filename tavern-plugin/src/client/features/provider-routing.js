// 设置 › 模型 › 渠道卡片内的「模型上游路由（固定提供商）」零补丁配置区。
// 挂载在 settings.models.provider-card 槽位，支持 NanoGPT / OpenRouter / 任意聚合网关。
function createProviderRoutingFeature({ React, ReactDOM }) {
	function detectEditorBaseUrl(row) {
		if (!row) return "";
		const inputs = row.querySelectorAll("input[type='url'], input[type='text'], input:not([type])");
		for (let i = 0; i < inputs.length; i += 1) {
			const value = String(inputs[i].value || "").trim();
			if (/^https?:\/\//i.test(value)) return value;
		}
		return "";
	}

	function findProviderEditorFoldAnchor(row) {
		if (!row) return null;
		for (const el of row.children) {
			const details = el.querySelector(":scope > details");
			if (details) return { editor: el, before: details };
			const folds = el.querySelectorAll(':scope > section[class*="_fold"]');
			if (folds.length > 0) return { editor: el, before: folds[folds.length - 1] };
		}
		return null;
	}

	function mountProviderEditorExtension(row, className) {
		const found = findProviderEditorFoldAnchor(row);
		if (!found) return null;
		const { editor, before } = found;
		let node = editor.querySelector(":scope > ." + className);
		if (!node) {
			node = document.createElement("div");
			node.className = className;
			editor.insertBefore(node, before);
		}
		return { node, row };
	}

	// The host replaces the editor when a provider row opens or closes.
	// All extensions in the same row share one observer, never watching portal content.
	const editorRows = new WeakMap();
	function useProviderEditorMount(anchor, className) {
		const [mount, setMount] = React.useState(null);
		React.useEffect(() => {
			const row = anchor.current?.closest("li");
			if (!row) return;
			let group = editorRows.get(row);
			if (!group) {
				const listeners = new Set();
				const observer = new MutationObserver(() => listeners.forEach(refresh => refresh()));
				observer.observe(row, { childList: true });
				group = { listeners, observer };
				editorRows.set(row, group);
			}
			let mountedNode;
			const update = () => {
				const next = mountProviderEditorExtension(row, className);
				if (mountedNode && mountedNode !== next?.node) mountedNode.remove();
				mountedNode = next?.node;
				setMount(current => current?.node === next?.node ? current : next);
			};
			group.listeners.add(update);
			update();
			return () => {
				group.listeners.delete(update);
				mountedNode?.remove();
				if (!group.listeners.size) {
					group.observer.disconnect();
					editorRows.delete(row);
				}
			};
		}, [anchor, className]);
		return mount;
	}

	function ProviderRouting(props) {
		const h = React.createElement;
		const provider = props.provider.provider;
		const anchor = React.useRef(null);
		const mount = useProviderEditorMount(anchor, "dsh-tavern-provider-routing");
		const Section = typeof tavernModernUi !== "undefined" ? tavernModernUi?.settings?.ProviderRoutingSection : null;
		const panel = mount && Section ? ReactDOM.createPortal(
			h(Section, {
				provider,
				defaultBaseURL: String(props.provider.defaultBaseURL || ""),
				baseURLOverride: detectEditorBaseUrl(mount.row),
			}),
			mount.node
		) : null;
		return h(React.Fragment, null, h("span", { ref: anchor, hidden: true }), panel);
	}

	return {
		ProviderRouting, useProviderEditorMount,
		findProviderEditorFoldAnchor: findProviderEditorFoldAnchor,
		mountProviderEditorExtension: mountProviderEditorExtension
	};
}
