// 设置 › 模型 › Google Vertex AI 的地区 (Region) 选择器。
// 通过 globalThis[Symbol.for('dsh.vertexRegion')] 发布，由 bin/settings-models-endpoints-patch.mjs 注入到
// dsh-client-ui-settings-models 的 ProviderEditor 中。
function createVertexRegionFeature({ React, rpc }) {
	// DSH owns the draft/confirm popover and its field classes. Both shells share endpoint state.
	const { VERTEX_REGIONS, normalizeLocation, parseProjectFromUrl, parseLocationFromUrl, buildVertexBaseUrl, useVertexRegion } = tavernModernUi.settings.vertex;

	function formatRegionLabel(id) {
		if (!id) return (globalThis.__dshTavernT?.("vertexRegion.dc3ce41e") ?? "未指定（跟随 API Key 地区）");
		const entry = VERTEX_REGIONS.find(function (item) { return item.id === id; });
		return entry ? entry.id + " (" + entry.label + ")" : id;
	}

	function VertexRegionField(props) {
		const h = React.createElement;
		const { activeRegion, activeProject, urlProject, urlLocation, detectedProject, pendingRegion,
			manualProject, probing, handleProjectChange, applyRegion: selectRegion } = useVertexRegion(props, rpc);
		const [open, setOpen] = React.useState(false);
		const [filter, setFilter] = React.useState("");
		const [draftRegion, setDraftRegion] = React.useState(urlLocation || "global");
		const rootRef = React.useRef(null);
		const filterRef = React.useRef(null);
		const projectRef = React.useRef(null);
		// 点击弹窗外部时关闭
		React.useEffect(function () {
			if (!open || !rootRef.current) return;
			const doc = rootRef.current.ownerDocument;
			const onPointerDown = function (event) {
				if (rootRef.current && !rootRef.current.contains(event.target)) {
					setOpen(false);
				}
			};
			doc.addEventListener("pointerdown", onPointerDown, true);
			if (filterRef.current) filterRef.current.focus();
			return function () { doc.removeEventListener("pointerdown", onPointerDown, true); };
		}, [open]);

		const query = filter.trim().toLowerCase();
		const filtered = VERTEX_REGIONS.filter(function (item) {
			if (!query) return true;
			return item.id.toLowerCase().includes(query) || item.label.toLowerCase().includes(query);
		});
		const customCandidate = query && normalizeLocation(query) && !VERTEX_REGIONS.some(function (item) { return item.id === query; })
			? normalizeLocation(query)
			: "";

		function openMenu() {
			if (props.disabled) return;
			setDraftRegion(activeRegion || "global");
			setFilter("");
			setOpen(function (current) { return !current; });
		}

		function applyRegion(regionId) {
			setOpen(false);
			selectRegion(regionId);
			if (!activeProject) projectRef.current?.focus();
		}

		function handlePopoverKeyDown(event) {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				setOpen(false);
				return;
			}
			const list = customCandidate
				? filtered.concat([{ id: customCandidate, label: (globalThis.__dshTavernT?.("vertexRegion.16bcbd9f") ?? "自定义地区") }])
				: filtered;
			if (!list.length) return;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				const index = list.findIndex(function (item) { return item.id === draftRegion; });
				const step = event.key === "ArrowDown" ? 1 : -1;
				const nextIndex = index < 0 ? 0 : (index + step + list.length) % list.length;
				setDraftRegion(list[nextIndex].id);
			} else if (event.key === "Enter") {
				event.preventDefault();
				const chosen = list.some(function (item) { return item.id === draftRegion; }) ? draftRegion : list[0].id;
				applyRegion(chosen);
			}
		}

		const showProjectInput = !urlProject && !detectedProject;
		const regionHint = pendingRegion && !activeProject
			? (globalThis.__dshTavernT ? globalThis.__dshTavernT("vertexRegion.fd7e1c3c", { p0: pendingRegion }) : ("已选择 " + pendingRegion + "，但尚未识别到 Project ID，当前端点未生效；请填写上方 Project ID。"))
			: !urlLocation
				? (globalThis.__dshTavernT?.("vertexRegion.08777a57") ?? "未显式指定地区端点时，Vertex 会按 API Key 绑定地区路由；Gemini 3/4 仅在 global 可用，请确认已选 global 并保存。")
				: urlLocation !== "global"
					? (globalThis.__dshTavernT ? globalThis.__dshTavernT("vertexRegion.9f03f85d", { p0: urlLocation }) : ("Gemini 3/4 仅在 global 地区可用；当前已切换到 " + urlLocation + "。"))
					: "";

		const kit = tavernModernUi.UI;
		return h(tavernModernUi.TavernUiRoot, null, h("div", { className: (props.fieldClassName ? props.fieldClassName + " " : "") + "dsh-vertex-region-field", ref: rootRef },
			h("span", { className: props.labelClassName || "dsh-vertex-region-label" }, (globalThis.__dshTavernT?.("vertexRegion.f358f130") ?? "地区 (Region)")),
			h("div", { className: "dsh-vertex-region-anchor" },
				h("button", {
					type: "button",
					className: (props.inputClassName ? props.inputClassName + " " : "") + "dsh-vertex-region-trigger",
					"aria-label": (globalThis.__dshTavernT?.("vertexRegion.f358f130") ?? "地区 (Region)"),
					"aria-haspopup": "listbox",
					"aria-expanded": open,
					disabled: props.disabled,
					onClick: openMenu
				},
					h("span", { className: "dsh-vertex-region-value" }, formatRegionLabel(activeRegion)),
					h("span", { className: "dsh-vertex-region-caret", "aria-hidden": "true" }, open ? "▴" : "▾")
				),
				open ? h("div", {
					className: "dsh-vertex-region-popover",
					role: "dialog",
					"aria-label": (globalThis.__dshTavernT?.("vertexRegion.2b72b4da") ?? "选择 Vertex 地区"),
					onKeyDown: handlePopoverKeyDown
				},
					h("div", { className: "dsh-vertex-region-filter" },
						h("span", { className: "dsh-vertex-region-filter-label" }, (globalThis.__dshTavernT?.("vertexRegion.5270860e") ?? "过滤")),
						h(kit.SearchInput, {
							ref: filterRef,
							onClear: () => setFilter(""),
							value: filter,
							placeholder: (globalThis.__dshTavernT?.("vertexRegion.69f1a0ae") ?? "输入文本以进行过滤"),
							"aria-label": (globalThis.__dshTavernT?.("vertexRegion.927ff177") ?? "过滤地区"),
							onChange: function (event) { setFilter(event.target.value); }
						})
					),
					h("ul", { className: "dsh-vertex-region-list", role: "listbox", "aria-label": (globalThis.__dshTavernT?.("vertexRegion.26208cb6") ?? "地区列表") },
						filtered.map(function (item) {
							const selected = draftRegion === item.id;
							return h("li", {
								key: item.id,
								role: "option",
								"aria-selected": selected,
								className: "dsh-vertex-region-option" + (selected ? " is-selected" : ""),
								onClick: function () { setDraftRegion(item.id); },
								onDoubleClick: function () { applyRegion(item.id); }
							}, item.id + " (" + item.label + ")");
						}),
						customCandidate ? h("li", {
							key: "__custom__:" + customCandidate,
							role: "option",
							"aria-selected": draftRegion === customCandidate,
							className: "dsh-vertex-region-option is-custom" + (draftRegion === customCandidate ? " is-selected" : ""),
							onClick: function () { setDraftRegion(customCandidate); },
							onDoubleClick: function () { applyRegion(customCandidate); }
						}, (globalThis.__dshTavernT ? globalThis.__dshTavernT("vertexRegion.dc61e5c2", { p0: customCandidate }) : ("使用自定义地区：" + customCandidate))) : null,
						!filtered.length && !customCandidate ? h("li", { className: "dsh-vertex-region-empty" }, (globalThis.__dshTavernT?.("vertexRegion.3b181c3a") ?? "没有匹配的地区")) : null
					),
					h("div", { className: "dsh-vertex-region-actions" },
						h(kit.Button, {
							type: "button", size: "sm", variant: "secondary",
							onClick: function () { setOpen(false); }
						}, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
						h(kit.Button, {
							type: "button", size: "sm", variant: "primary",
							disabled: !normalizeLocation(draftRegion),
							onClick: function () { applyRegion(draftRegion); }
						}, (globalThis.__dshTavernT?.("vertexRegion.f526c899") ?? "确定"))
					)
				) : null
			),
			showProjectInput ? h("div", { className: "dsh-vertex-project-row" },
				h(kit.Input, {
					ref: projectRef,
					type: "text",
					value: manualProject,
					placeholder: probing ? (globalThis.__dshTavernT?.("vertexRegion.2f0ff449") ?? "正在自动识别 Project ID…") : (globalThis.__dshTavernT?.("vertexRegion.88b427f0") ?? "填写 GCP Project ID（用于生成地区端点）"),
					"aria-label": "GCP Project ID",
					disabled: props.disabled,
					onChange: event => handleProjectChange(event.target.value)
				})
			) : null,
			regionHint ? h("p", { className: "dsh-vertex-region-hint" }, regionHint) : null
		));
	}

	function register(ctx) {
		const key = Symbol.for("dsh.vertexRegion");
		const published = Object.freeze({ VertexRegionField: VertexRegionField });
		if (ctx && typeof ctx.effect === "function") {
			ctx.effect(function () {
				globalThis[key] = published;
				return function () {
					if (globalThis[key] === published) delete globalThis[key];
				};
			}, "dsh-tavern: vertex region field");
			return;
		}
		globalThis[key] = published;
	}

	return { VertexRegionField: VertexRegionField, register: register, VERTEX_REGIONS: VERTEX_REGIONS, buildVertexBaseUrl: buildVertexBaseUrl, parseLocationFromUrl: parseLocationFromUrl, parseProjectFromUrl: parseProjectFromUrl };
}
