// 设置 › 模型 › 渠道卡片内的「模型上游路由（固定提供商）」零补丁配置区。
// 挂载在 settings.models.provider-card 槽位，支持 NanoGPT / OpenRouter / 任意聚合网关。
function createProviderRoutingFeature({ React, ReactDOM, rpc, HelpTip }) {
	function tr(key, fallback, params) {
		if (typeof globalThis.__dshTavernT === "function") {
			return globalThis.__dshTavernT(key, params) ?? fallback;
		}
		if (!params) return fallback;
		return String(fallback).replace(/\{([a-zA-Z0-9_]+)\}/g, function (_, name) {
			return params[name] === undefined ? "" : String(params[name]);
		});
	}

	function isNanoGptUrl(url) {
		if (typeof url !== "string") return false;
		const trimmed = url.trim();
		if (!trimmed) return false;
		try {
			const host = new URL(trimmed).hostname.toLowerCase();
			return host === "nano-gpt.com" || host.endsWith(".nano-gpt.com");
		} catch (_) {
			return /(?:^|\/|\.)nano-gpt\.com(?:[/:]|$)/i.test(trimmed);
		}
	}

	function detectEditorBaseUrl(row) {
		if (!row) return "";
		const inputs = row.querySelectorAll("input[type='url'], input[type='text'], input:not([type])");
		for (let i = 0; i < inputs.length; i += 1) {
			const value = String(inputs[i].value || "").trim();
			if (/^https?:\/\//i.test(value)) return value;
		}
		return "";
	}

	function formatPricePerMillion(per1k) {
		if (typeof per1k !== "number" || !Number.isFinite(per1k)) return "";
		const perM = per1k * 1000;
		if (perM === 0) return "$0/M";
		if (perM < 0.01) return "$" + perM.toFixed(4) + "/M";
		if (perM < 0.1) return "$" + perM.toFixed(3) + "/M";
		return "$" + perM.toFixed(2) + "/M";
	}

	function parseManualIds(text) {
		return String(text || "")
			.split(/[\s,，;；]+/)
			.map(function (item) { return item.trim(); })
			.filter(Boolean);
	}

	function mergeUnique(list, incoming) {
		const out = [];
		const seen = new Set();
		for (const item of list.concat(incoming)) {
			const id = String(item || "").trim();
			if (!id || seen.has(id)) continue;
			seen.add(id);
			out.push(id);
		}
		return out;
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
