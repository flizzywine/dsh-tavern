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
		const [expanded, setExpanded] = React.useState(false);
		const [routingMap, setRoutingMap] = React.useState({});
		const [models, setModels] = React.useState([]);
		const [baseUrl, setBaseUrl] = React.useState(String(props.provider.defaultBaseURL || ""));
		const [selectedModel, setSelectedModel] = React.useState("");
		const [customModel, setCustomModel] = React.useState("");
		const [manualInput, setManualInput] = React.useState("");
		const [busy, setBusy] = React.useState(false);
		const [statusText, setStatusText] = React.useState("");
		const [error, setError] = React.useState("");
		const [nanoLoading, setNanoLoading] = React.useState(false);
		const [nanoError, setNanoError] = React.useState("");
		const [nanoResult, setNanoResult] = React.useState(null);
		const [nanoCacheOnly, setNanoCacheOnly] = React.useState(false);
		const [nanoFilter, setNanoFilter] = React.useState("");

		const applySettingsPayload = React.useCallback(function (result) {
			const settings = result && result.settings ? result.settings : {};
			const byProvider = settings.modelProviderRouting && settings.modelProviderRouting[provider]
				? settings.modelProviderRouting[provider]
				: {};
			setRoutingMap(byProvider);
			const catalog = Array.isArray(result && result.modelCatalog) ? result.modelCatalog : [];
			const group = catalog.find(function (item) { return item && item.provider === provider; });
			const catalogModels = Array.isArray(group && group.models) ? group.models : [];
			setModels(catalogModels);
			const configuredUrl = result && result.providerBaseUrls && result.providerBaseUrls[provider]
				? String(result.providerBaseUrls[provider])
				: "";
			setBaseUrl(configuredUrl || String(props.provider.defaultBaseURL || ""));
			setSelectedModel(function (current) {
				if (current) return current;
				const configuredIds = Object.keys(byProvider);
				if (configuredIds.length) return configuredIds[0];
				if (catalogModels.length) return catalogModels[0].id;
				return "";
			});
		}, [provider, props.provider.defaultBaseURL]);

		React.useEffect(function () {
			if (!mount) return;
			let active = true;
			setError("");
			rpc("getTavernSettings").then(function (result) {
				if (active) applySettingsPayload(result);
			}, function (err) {
				if (active) setError(tr("providerRouting.readFailed", "读取失败：{p0}", { p0: err.message }));
			});
			return function () {
				active = false;
			};
		}, [mount, provider, applySettingsPayload]);

		const activeModel = selectedModel === "__custom__" ? customModel.trim() : selectedModel.trim();
		const activeEntry = activeModel && routingMap[activeModel]
			? routingMap[activeModel]
			: { only: [], allowFallbacks: false };
		const configuredEntries = Object.entries(routingMap);
		const detectedBaseUrl = baseUrl || detectEditorBaseUrl(mount?.row);
		const isNanoGpt = isNanoGptUrl(detectedBaseUrl) || /nanogpt/i.test(provider);

		// Reset fetched NanoGPT list when switching models
		React.useEffect(function () {
			setNanoResult(null);
			setNanoError("");
		}, [activeModel]);

		async function saveModelRouting(modelId, nextOnly, nextAllowFallbacks) {
			const targetModel = String(modelId || "").trim();
			if (!targetModel) {
				setError(tr("providerRouting.modelRequired", "请先选择或填写模型 ID"));
				return;
			}
			setBusy(true);
			setError("");
			setStatusText("");
			try {
				const res = await rpc("updateTavernSettings", {
					patch: {
						modelProviderRouting: {
							provider: provider,
							model: targetModel,
							only: nextOnly,
							allowFallbacks: nextAllowFallbacks === true
						}
					}
				});
				const nextMap = res && res.settings && res.settings.modelProviderRouting && res.settings.modelProviderRouting[provider]
					? res.settings.modelProviderRouting[provider]
					: {};
				setRoutingMap(nextMap);
				setStatusText(nextOnly.length
					? tr("providerRouting.saved", "已保存，立即生效")
					: tr("providerRouting.cleared", "已清除该模型路由"));
			} catch (err) {
				setError(err.message || String(err));
			} finally {
				setBusy(false);
			}
		}

		function handleAddManual() {
			const ids = parseManualIds(manualInput);
			if (!ids.length) return;
			const nextOnly = mergeUnique(activeEntry.only, ids);
			setManualInput("");
			void saveModelRouting(activeModel, nextOnly, activeEntry.allowFallbacks);
		}

		function handleRemoveOnly(id) {
			const nextOnly = activeEntry.only.filter(function (item) { return item !== id; });
			void saveModelRouting(activeModel, nextOnly, activeEntry.allowFallbacks);
		}

		function handleToggleUpstream(id) {
			const exists = activeEntry.only.includes(id);
			const nextOnly = exists
				? activeEntry.only.filter(function (item) { return item !== id; })
				: activeEntry.only.concat([id]);
			void saveModelRouting(activeModel, nextOnly, activeEntry.allowFallbacks);
		}

		function handleToggleFallbacks(checked) {
			if (!activeEntry.only.length) return;
			void saveModelRouting(activeModel, activeEntry.only, checked);
		}

		async function handleFetchNanoGpt() {
			if (!activeModel) {
				setNanoError(tr("providerRouting.modelRequired", "请先选择或填写模型 ID"));
				return;
			}
			setNanoLoading(true);
			setNanoError("");
			try {
				const result = await rpc("listNanoGptModelProviders", { modelId: activeModel });
				setNanoResult(result);
			} catch (err) {
				setNanoError(err.message || String(err));
			} finally {
				setNanoLoading(false);
			}
		}

		// Build deduplicated model dropdown options from catalog + saved rules
		const optionIds = [];
		const seenOptionIds = new Set();
		for (const item of models) {
			if (!item || !item.id || seenOptionIds.has(item.id)) continue;
			seenOptionIds.add(item.id);
			optionIds.push({ id: item.id, label: item.name && item.name !== item.id ? item.name + " (" + item.id + ")" : item.id });
		}
		for (const [modelId] of configuredEntries) {
			if (seenOptionIds.has(modelId)) continue;
			seenOptionIds.add(modelId);
			optionIds.push({ id: modelId, label: modelId });
		}

		const nanoProviders = Array.isArray(nanoResult && nanoResult.providers) ? nanoResult.providers : [];
		const filterQuery = nanoFilter.trim().toLowerCase();
		const filteredNanoProviders = nanoProviders.filter(function (item) {
			if (nanoCacheOnly && !item.supportsPromptCaching) return false;
			if (!filterQuery) return true;
			return item.provider.toLowerCase().includes(filterQuery)
				|| (item.displayName && item.displayName.toLowerCase().includes(filterQuery))
				|| (item.quantization && item.quantization.toLowerCase().includes(filterQuery));
		});

		const Routing = tavernModernUi.settings.ProviderRoutingUi;
		const panel = mount ? ReactDOM.createPortal(
			h(Routing, {
				tr, expanded, setExpanded, configuredEntries, activeModel, activeEntry, selectedModel, customModel,
				setCustomModel, optionIds, busy, statusText, error, manualInput, setManualInput, handleAddManual, handleRemoveOnly,
				selectModel: id => { setSelectedModel(id); setStatusText(""); setError(""); },
				clear: id => saveModelRouting(id, [], false), handleToggleFallbacks, isNanoGpt, nanoLoading, nanoError,
				nanoResult, nanoProviders, nanoFilter, setNanoFilter, nanoCacheOnly, setNanoCacheOnly,
				handleFetchNanoGpt, filteredNanoProviders, handleToggleUpstream, formatPricePerMillion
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
