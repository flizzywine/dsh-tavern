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

		const Routing = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.ProviderRoutingUi;
		const panel = mount ? ReactDOM.createPortal(
			Routing ? h(Routing, {
				tr, expanded, setExpanded, configuredEntries, activeModel, activeEntry, selectedModel, customModel,
				setCustomModel, optionIds, busy, statusText, error, manualInput, setManualInput, handleAddManual, handleRemoveOnly,
				selectModel: id => { setSelectedModel(id); setStatusText(""); setError(""); },
				clear: id => saveModelRouting(id, [], false), handleToggleFallbacks, isNanoGpt, nanoLoading, nanoError,
				nanoResult, nanoProviders, nanoFilter, setNanoFilter, nanoCacheOnly, setNanoCacheOnly,
				handleFetchNanoGpt, filteredNanoProviders, handleToggleUpstream, formatPricePerMillion
			}) : h("details", {
				className: "dsh-tavern-routing-details",
				open: expanded,
				onToggle: function (event) { setExpanded(event.currentTarget.open); }
			},
				h("summary", { className: "dsh-tavern-routing-summary" },
					h("span", { className: "dsh-tavern-routing-summary-title" },
						tr("providerRouting.title", "模型上游路由（固定提供商）")),
					configuredEntries.length > 0
						? h("span", { className: "dsh-tavern-routing-count" },
							tr("providerRouting.configuredCount", "已固定 {p0} 个模型", { p0: configuredEntries.length }))
						: null,
					HelpTip ? h(HelpTip, { label: tr("providerRouting.helpLabel", "模型上游路由说明") },
						tr("providerRouting.helpText", "为 NanoGPT、OpenRouter 等聚合渠道的指定模型固定上游提供商（请求体注入 provider.only 与 allow_fallbacks），有助于稳定 Prompt Cache 命中率。改完立即生效，不用点应用。")) : null
				),
				h("div", { className: "dsh-tavern-routing-body" },
					configuredEntries.length > 0 ? h("div", { className: "dsh-tavern-routing-configured" },
						configuredEntries.map(function (pair) {
							const modelId = pair[0];
							const entry = pair[1];
							const isCurrent = activeModel === modelId;
							return h("div", {
								key: modelId,
								className: "dsh-tavern-routing-rule" + (isCurrent ? " is-active" : "")
							},
								h("button", {
									type: "button",
									className: "dsh-tavern-routing-rule-select",
									onClick: function () {
										if (seenOptionIds.has(modelId)) {
											setSelectedModel(modelId);
										} else {
											setSelectedModel("__custom__");
											setCustomModel(modelId);
										}
									}
								},
									h("span", { className: "dsh-tavern-routing-rule-model" }, modelId),
									h("span", { className: "dsh-tavern-routing-rule-targets" },
										entry.only.join(", ") + " · " + (entry.allowFallbacks
											? tr("providerRouting.fallbackOn", "允许回退")
											: tr("providerRouting.fallbackOff", "严格固定")))
								),
								h("button", {
									type: "button",
									className: "dsh-tavern-routing-rule-clear",
									disabled: busy,
									onClick: function () { void saveModelRouting(modelId, [], false); }
								}, tr("providerRouting.clear", "清除"))
							);
						})
					) : null,

					h("div", { className: "dsh-tavern-routing-field" },
						h("label", { className: "dsh-tavern-routing-label" }, tr("providerRouting.modelLabel", "目标模型")),
						h("div", { className: "dsh-tavern-routing-model-row" },
							h("select", {
								className: "dsh-tavern-routing-select",
								value: selectedModel || (optionIds.length ? "" : "__custom__"),
								disabled: busy,
								onChange: function (event) {
									setSelectedModel(event.target.value);
									setStatusText("");
									setError("");
								}
							},
								optionIds.length === 0 ? h("option", { value: "" }, tr("providerRouting.noCatalogModels", "（目录暂无模型，请选择手动输入）")) : null,
								optionIds.map(function (opt) {
									return h("option", { key: opt.id, value: opt.id }, opt.label);
								}),
								h("option", { value: "__custom__" }, tr("providerRouting.customModelOption", "手动输入模型 ID…"))
							),
							(selectedModel === "__custom__" || optionIds.length === 0) ? h("input", {
								type: "text",
								className: "dsh-tavern-routing-input",
								value: customModel,
								placeholder: tr("providerRouting.customModelPlaceholder", "例如 google/gemma-4-31b-it"),
								disabled: busy,
								onChange: function (event) {
									if (selectedModel !== "__custom__") setSelectedModel("__custom__");
									setCustomModel(event.target.value);
								}
							}) : null
						)
					),

					h("div", { className: "dsh-tavern-routing-field" },
						h("div", { className: "dsh-tavern-routing-label-row" },
							h("span", { className: "dsh-tavern-routing-label" }, tr("providerRouting.onlyLabel", "固定上游提供商（only）")),
							activeEntry.only.length > 0 ? h("button", {
								type: "button",
								className: "dsh-tavern-routing-link",
								disabled: busy,
								onClick: function () { void saveModelRouting(activeModel, [], false); }
							}, tr("providerRouting.clearAll", "清空")) : null
						),
						activeEntry.only.length > 0
							? h("div", { className: "dsh-tavern-routing-chips" },
								activeEntry.only.map(function (id) {
									return h("span", { key: id, className: "dsh-tavern-routing-chip" },
										h("span", { className: "dsh-tavern-routing-chip-id" }, id),
										h("button", {
											type: "button",
											className: "dsh-tavern-routing-chip-remove",
											"aria-label": tr("providerRouting.removeUpstream", "移除 {p0}", { p0: id }),
											disabled: busy,
											onClick: function () { handleRemoveOnly(id); }
										}, "×")
									);
								})
							)
							: h("p", { className: "dsh-tavern-routing-empty-hint" },
								tr("providerRouting.emptyHint", "未配置固定上游；将按渠道默认策略自动路由。")),
						h("div", { className: "dsh-tavern-routing-manual-row" },
							h("input", {
								type: "text",
								className: "dsh-tavern-routing-input",
								value: manualInput,
								placeholder: tr("providerRouting.manualPlaceholder", "手动输入提供商 ID，逗号分隔（如 creekside, inferact）"),
								disabled: busy || !activeModel,
								onChange: function (event) { setManualInput(event.target.value); },
								onKeyDown: function (event) {
									if (event.key === "Enter") {
										event.preventDefault();
										handleAddManual();
									}
								}
							}),
							h("button", {
								type: "button",
								className: "dsh-tavern-routing-btn",
								disabled: busy || !activeModel || !manualInput.trim(),
								onClick: handleAddManual
							}, tr("providerRouting.add", "添加"))
						)
					),

					h("label", { className: "dsh-tavern-routing-toggle" },
						h("input", {
							type: "checkbox",
							checked: activeEntry.allowFallbacks === true,
							disabled: busy || !activeEntry.only.length,
							onChange: function (event) { handleToggleFallbacks(event.target.checked); }
						}),
						h("span", null, tr("providerRouting.allowFallbacks", "允许在指定上游不可用时回退到其他上游（allow_fallbacks）"))
					),

					statusText ? h("p", { className: "dsh-tavern-routing-status", role: "status" }, statusText) : null,
					error ? h("p", { className: "dsh-tavern-routing-error", role: "alert" }, error) : null,

					isNanoGpt ? h("div", { className: "dsh-tavern-routing-nanogpt" },
						h("div", { className: "dsh-tavern-routing-nanogpt-head" },
							h("button", {
								type: "button",
								className: "dsh-tavern-routing-btn is-primary",
								disabled: nanoLoading || !activeModel,
								onClick: handleFetchNanoGpt
							}, nanoLoading
								? tr("providerRouting.fetching", "正在拉取 NanoGPT 上游列表…")
								: tr("providerRouting.fetchNanoGpt", "拉取 NanoGPT 上游列表")),
							nanoResult ? h("span", { className: "dsh-tavern-routing-meta" },
								tr("providerRouting.nanoCount", "共 {p0} 个上游", { p0: nanoProviders.length })) : null
						),
						nanoError ? h("p", { className: "dsh-tavern-routing-error", role: "alert" }, nanoError) : null,
						nanoResult ? h("div", { className: "dsh-tavern-routing-nanogpt-list-wrap" },
							h("div", { className: "dsh-tavern-routing-nanogpt-filters" },
								h("input", {
									type: "text",
									className: "dsh-tavern-routing-input is-compact",
									value: nanoFilter,
									placeholder: tr("providerRouting.filterPlaceholder", "按名称或量化过滤…"),
									onChange: function (event) { setNanoFilter(event.target.value); }
								}),
								h("label", { className: "dsh-tavern-routing-toggle is-compact" },
									h("input", {
										type: "checkbox",
										checked: nanoCacheOnly,
										onChange: function (event) { setNanoCacheOnly(event.target.checked); }
									}),
									h("span", null, tr("providerRouting.cacheOnly", "仅看支持缓存"))
								)
							),
							filteredNanoProviders.length > 0
								? h("ul", { className: "dsh-tavern-routing-nanogpt-list" },
									filteredNanoProviders.map(function (item) {
										const checked = activeEntry.only.includes(item.provider);
										const cachePrice = formatPricePerMillion(item.pricing && item.pricing.cacheReadInputPer1kTokens);
										const inPrice = formatPricePerMillion(item.pricing && item.pricing.inputPer1kTokens);
										const outPrice = formatPricePerMillion(item.pricing && item.pricing.outputPer1kTokens);
										const metrics = [];
										if (cachePrice) metrics.push(tr("providerRouting.metricCachePrice", "缓存读 {p0}", { p0: cachePrice }));
										if (inPrice && outPrice) metrics.push(tr("providerRouting.metricInOut", "输入/输出 {p0}/{p1}", { p0: inPrice, p1: outPrice }));
										if (item.cacheReadRate !== null) metrics.push(tr("providerRouting.metricCacheRate", "命中 {p0}%", { p0: Math.round(item.cacheReadRate * 100) }));
										if (item.uptimePct !== null) metrics.push(tr("providerRouting.metricUptime", "在线 {p0}%", { p0: item.uptimePct }));
										if (item.tps !== null) metrics.push(Math.round(item.tps) + " tok/s");
										if (item.ttftMs !== null) metrics.push("TTFT " + Math.round(item.ttftMs) + "ms");
										return h("li", {
											key: item.provider,
											className: "dsh-tavern-routing-nanogpt-item" + (checked ? " is-checked" : "") + (!item.available ? " is-unavailable" : "")
										},
											h("label", { className: "dsh-tavern-routing-nanogpt-row" },
												h("input", {
													type: "checkbox",
													checked: checked,
													disabled: busy,
													onChange: function () { handleToggleUpstream(item.provider); }
												}),
												h("div", { className: "dsh-tavern-routing-nanogpt-info" },
													h("div", { className: "dsh-tavern-routing-nanogpt-top" },
														h("strong", { className: "dsh-tavern-routing-nanogpt-name" }, item.displayName),
														h("code", { className: "dsh-tavern-routing-nanogpt-id" }, item.provider),
														item.supportsPromptCaching
															? h("span", { className: "dsh-tavern-routing-badge is-good" }, tr("providerRouting.badgeCache", "支持缓存"))
															: h("span", { className: "dsh-tavern-routing-badge is-muted" }, tr("providerRouting.badgeNoCache", "无缓存")),
														item.quantization
															? h("span", { className: "dsh-tavern-routing-badge" }, item.quantization)
															: null,
														!item.available
															? h("span", { className: "dsh-tavern-routing-badge is-warn" }, tr("providerRouting.badgeUnavailable", "暂不可用"))
															: null
													),
													metrics.length > 0
														? h("div", { className: "dsh-tavern-routing-nanogpt-metrics" }, metrics.join(" · "))
														: null
												)
											)
										);
									})
								)
								: h("p", { className: "dsh-tavern-routing-empty-hint" }, tr("providerRouting.noMatchingUpstreams", "没有匹配的上游提供商"))
						) : null
					) : null
				)
			),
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
