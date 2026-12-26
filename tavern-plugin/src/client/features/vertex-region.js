// 设置 › 模型 › Google Vertex AI 的地区 (Region) 选择器。
// 通过 globalThis[Symbol.for('dsh.vertexRegion')] 发布，由 bin/settings-models-endpoints-patch.mjs 注入到
// dsh-client-ui-settings-models 的 ProviderEditor 中。
function createVertexRegionFeature({ React, rpc }) {
	// The legacy controller keeps all state and RPCs; the optional UI owns presentation.
	function renderVertexControlsUi(name, children) {
		const controls = typeof tavernModernUi !== "undefined" && tavernModernUi?.settings?.SettingsControls;
		const View = controls && controls[name];
		return typeof View === "function" ? React.createElement(View, null, children) : children;
	}

	const VERTEX_REGIONS = [
		{ id: "global", label: (globalThis.__dshTavernT?.("vertexRegion.f0ab8954") ?? "全球") },
		{ id: "asia-east1", label: (globalThis.__dshTavernT?.("vertexRegion.61943548") ?? "台湾") },
		{ id: "asia-east2", label: (globalThis.__dshTavernT?.("vertexRegion.a2e27dde") ?? "香港") },
		{ id: "asia-northeast1", label: (globalThis.__dshTavernT?.("vertexRegion.fc21b57c") ?? "东京") },
		{ id: "asia-northeast3", label: (globalThis.__dshTavernT?.("vertexRegion.67263135") ?? "首尔") },
		{ id: "asia-south1", label: (globalThis.__dshTavernT?.("vertexRegion.72eb7b01") ?? "孟买") },
		{ id: "asia-southeast1", label: (globalThis.__dshTavernT?.("vertexRegion.feada698") ?? "新加坡") },
		{ id: "asia-southeast2", label: (globalThis.__dshTavernT?.("vertexRegion.0c3b33f2") ?? "雅加达") },
		{ id: "australia-southeast1", label: (globalThis.__dshTavernT?.("vertexRegion.b9281e4d") ?? "悉尼") },
		{ id: "us-central1", label: (globalThis.__dshTavernT?.("vertexRegion.0b16b299") ?? "爱荷华") },
		{ id: "us-east1", label: (globalThis.__dshTavernT?.("vertexRegion.cb94896d") ?? "南卡罗来纳") },
		{ id: "us-east4", label: (globalThis.__dshTavernT?.("vertexRegion.8a75dc82") ?? "北弗吉尼亚") },
		{ id: "us-east5", label: (globalThis.__dshTavernT?.("vertexRegion.5968d6f9") ?? "俄亥俄") },
		{ id: "us-south1", label: (globalThis.__dshTavernT?.("vertexRegion.cf16e3a7") ?? "达拉斯") },
		{ id: "us-west1", label: (globalThis.__dshTavernT?.("vertexRegion.9ee8f4d8") ?? "俄勒冈") },
		{ id: "us-west4", label: (globalThis.__dshTavernT?.("vertexRegion.c7942bc0") ?? "拉斯维加斯") },
		{ id: "northamerica-northeast1", label: (globalThis.__dshTavernT?.("vertexRegion.9d1708ee") ?? "蒙特利尔") },
		{ id: "southamerica-east1", label: (globalThis.__dshTavernT?.("vertexRegion.0bcfa458") ?? "圣保罗") },
		{ id: "europe-central2", label: (globalThis.__dshTavernT?.("vertexRegion.e6f5ae98") ?? "华沙") },
		{ id: "europe-north1", label: (globalThis.__dshTavernT?.("vertexRegion.845e27b6") ?? "芬兰") },
		{ id: "europe-southwest1", label: (globalThis.__dshTavernT?.("vertexRegion.b83a5f54") ?? "马德里") },
		{ id: "europe-west1", label: (globalThis.__dshTavernT?.("vertexRegion.bd0de3fc") ?? "比利时") },
		{ id: "europe-west2", label: (globalThis.__dshTavernT?.("vertexRegion.b174f4f3") ?? "伦敦") },
		{ id: "europe-west3", label: (globalThis.__dshTavernT?.("vertexRegion.53c54c2b") ?? "法兰克福") },
		{ id: "europe-west4", label: (globalThis.__dshTavernT?.("vertexRegion.9969b6e7") ?? "荷兰") },
		{ id: "europe-west6", label: (globalThis.__dshTavernT?.("vertexRegion.6c32fd09") ?? "苏黎世") },
		{ id: "europe-west8", label: (globalThis.__dshTavernT?.("vertexRegion.e49abd28") ?? "米兰") },
		{ id: "europe-west9", label: (globalThis.__dshTavernT?.("vertexRegion.4d45f902") ?? "巴黎") },
		{ id: "me-central1", label: (globalThis.__dshTavernT?.("vertexRegion.c4c230ef") ?? "多哈") },
		{ id: "me-central2", label: (globalThis.__dshTavernT?.("vertexRegion.16c57c0b") ?? "达曼") },
		{ id: "me-west1", label: (globalThis.__dshTavernT?.("vertexRegion.2148e705") ?? "特拉维夫") }
	];

	function normalizeProject(value) {
		const project = typeof value === "string" ? value.trim() : "";
		return project && /^[A-Za-z0-9][A-Za-z0-9.:-]*$/.test(project) ? project : "";
	}

	function normalizeLocation(value) {
		const location = typeof value === "string" ? value.trim().toLowerCase() : "";
		return location && /^[a-z][a-z0-9-]{1,62}$/.test(location) ? location : "";
	}

	function parseProjectFromUrl(url) {
		if (typeof url !== "string") return "";
		const match = url.match(/\/projects\/([A-Za-z0-9.:-]+)\/locations\/[A-Za-z0-9-]+/);
		return match ? normalizeProject(match[1]) : "";
	}

	function parseLocationFromUrl(url) {
		if (typeof url !== "string") return "";
		const pathMatch = url.match(/\/projects\/[A-Za-z0-9.:-]+\/locations\/([A-Za-z0-9-]+)/);
		if (pathMatch) return normalizeLocation(pathMatch[1]);
		const hostMatch = url.match(/^https?:\/\/([a-z0-9-]+)-aiplatform\.googleapis\.com(?:[/:]|$)/i);
		return hostMatch ? normalizeLocation(hostMatch[1]) : "";
	}

	function buildVertexBaseUrl(project, location) {
		const id = normalizeProject(project);
		const loc = normalizeLocation(location);
		if (!id || !loc) return "";
		const host = loc === "global" ? "aiplatform.googleapis.com" : loc + "-aiplatform.googleapis.com";
		return "https://" + host + "/v1/projects/" + id + "/locations/" + loc;
	}

	function formatRegionLabel(id) {
		if (!id) return (globalThis.__dshTavernT?.("vertexRegion.dc3ce41e") ?? "未指定（跟随 API Key 地区）");
		const entry = VERTEX_REGIONS.find(function (item) { return item.id === id; });
		return entry ? entry.id + " (" + entry.label + ")" : id;
	}

	function VertexRegionField(props) {
		const h = React.createElement;
		const effectiveUrl = String(props.baseURL || props.fallbackBaseURL || "").trim();
		const urlProject = parseProjectFromUrl(effectiveUrl);
		const urlLocation = parseLocationFromUrl(effectiveUrl);

		const [open, setOpen] = React.useState(false);
		const [filter, setFilter] = React.useState("");
		const [draftRegion, setDraftRegion] = React.useState(urlLocation || "global");
		const [pendingRegion, setPendingRegion] = React.useState("");
		const [detectedProject, setDetectedProject] = React.useState("");
		const [manualProject, setManualProject] = React.useState("");
		const [probing, setProbing] = React.useState(false);

		const rootRef = React.useRef(null);
		const filterRef = React.useRef(null);
		const projectRef = React.useRef(null);
		const pendingRegionRef = React.useRef(pendingRegion);
		pendingRegionRef.current = pendingRegion;
		const onChangeBaseUrlRef = React.useRef(props.onChangeBaseURL);
		onChangeBaseUrlRef.current = props.onChangeBaseURL;

		const activeProject = urlProject || normalizeProject(manualProject) || detectedProject;
		const activeRegion = urlLocation || pendingRegion;

		// 当前 baseURL 未包含 project 时，尝试从后端（环境变量 / 已存或正在输入的 API Key）自动解析。
		// 解析成功后：若用户已选过待生效地区则立刻落盘；若当前还没有显式地区端点（空或 {location} 模板）
		// 则自动写入 global 端点，避免界面看似默认 global 实际却走 Express 回退到 API Key 绑定地区。
		React.useEffect(function () {
			if (urlProject) return;
			let alive = true;
			setProbing(true);
			rpc("resolveVertexConfig", {
				baseUrl: effectiveUrl,
				keyRef: props.keyRef || "",
				apiKey: props.keyDraft || ""
			}).then(function (result) {
				if (!alive) return;
				const found = normalizeProject(result && result.project);
				if (!found) return;
				setDetectedProject(found);
				const pending = pendingRegionRef.current;
				const shouldAutoFillGlobal = !effectiveUrl || effectiveUrl.indexOf("{location}") !== -1;
				const targetRegion = pending || (shouldAutoFillGlobal ? "global" : "");
				if (targetRegion && typeof onChangeBaseUrlRef.current === "function") {
					const nextUrl = buildVertexBaseUrl(found, targetRegion);
					if (nextUrl) {
						if (pending) setPendingRegion("");
						onChangeBaseUrlRef.current(nextUrl);
					}
				}
			}, function () {}).finally(function () {
				if (alive) setProbing(false);
			});
			return function () { alive = false; };
		}, [urlProject, effectiveUrl, props.keyRef, props.keyDraft]);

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
			const loc = normalizeLocation(regionId);
			if (!loc) return;
			setOpen(false);
			if (activeProject) {
				const nextUrl = buildVertexBaseUrl(activeProject, loc);
				if (nextUrl && typeof props.onChangeBaseURL === "function") {
					setPendingRegion("");
					props.onChangeBaseURL(nextUrl);
				}
				return;
			}
			setPendingRegion(loc);
			if (projectRef.current) {
				projectRef.current.focus();
			}
		}

		function handleProjectChange(event) {
			const raw = event.target.value;
			setManualProject(raw);
			const parsed = normalizeProject(raw);
			const loc = activeRegion || draftRegion || "global";
			if (parsed && loc && typeof props.onChangeBaseURL === "function") {
				const nextUrl = buildVertexBaseUrl(parsed, loc);
				if (nextUrl) {
					setPendingRegion("");
					props.onChangeBaseURL(nextUrl);
				}
			}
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

		const kit = typeof tavernModernUi !== "undefined" && tavernModernUi?.UI;
		return renderVertexControlsUi("VertexRegionUi", h("div", { className: (props.fieldClassName ? props.fieldClassName + " " : "") + "dsh-vertex-region-field", ref: rootRef },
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
						h(kit?.SearchInput || "input", {
							ref: filterRef,
							...(kit ? { onClear: () => setFilter("") } : { type: "text", className: "dsh-vertex-region-filter-input" }),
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
						h("button", {
							type: "button",
							className: "dsh-vertex-region-btn",
							onClick: function () { setOpen(false); }
						}, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
						h("button", {
							type: "button",
							className: "dsh-vertex-region-btn is-primary",
							disabled: !normalizeLocation(draftRegion),
							onClick: function () { applyRegion(draftRegion); }
						}, (globalThis.__dshTavernT?.("vertexRegion.f526c899") ?? "确定"))
					)
				) : null
			),
			showProjectInput ? h("div", { className: "dsh-vertex-project-row" },
				h(kit?.Input || "input", {
					ref: projectRef,
					type: "text",
					className: kit ? undefined : props.inputClassName || "dsh-vertex-project-input",
					value: manualProject,
					placeholder: probing ? (globalThis.__dshTavernT?.("vertexRegion.2f0ff449") ?? "正在自动识别 Project ID…") : (globalThis.__dshTavernT?.("vertexRegion.88b427f0") ?? "填写 GCP Project ID（用于生成地区端点）"),
					"aria-label": "GCP Project ID",
					disabled: props.disabled,
					onChange: handleProjectChange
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
