		// Dedicated Story Graph workbench panel (`dsh-tavern:story-graph`).
		// Renders the full directed stage graph, per-stage & global worldbook inspector,
		// entry conditions, live session stage switching, and dry-run gate debugging.
		function createStoryGraphPanelFeatureModule() {
			const NODE_W = 166;
			const NODE_H = 68;
			const COL_GAP = 26;
			const ROW_GAP = 46;
			const PAD_X = 18;
			const PAD_Y = 18;

			function entryKindMeta(kind) {
				if (kind === "initvar") return { label: "[initvar]", cls: "is-initvar" };
				if (kind === "mvu_update") return { label: "[mvu_update]", cls: "is-mvu" };
				if (kind === "mvu_code") return { label: "[mvu_code]", cls: "is-mvu" };
				if (kind === "constant") return { label: (globalThis.__dshTavernT?.("common.08a4dc38") ?? "常驻"), cls: "is-constant" };
				return { label: (globalThis.__dshTavernT?.("storyGraphPanel.cc1b21e8") ?? "关键词"), cls: "is-keyword" };
			}

			// Compute clean layered (x, y) positions for any directed graph starting at entryNodeId.
			function layoutStoryGraph(nodes, entryNodeId) {
				const list = Array.isArray(nodes) ? nodes : [];
				if (!list.length) return { width: 320, height: 120, positions: {}, edges: [] };
				const byId = Object.create(null);
				list.forEach(function (n) { byId[n.id] = n; });
				const depth = Object.create(null);
				const startId = byId[entryNodeId] ? entryNodeId : list[0].id;
				const queue = [startId];
				depth[startId] = 0;
				while (queue.length) {
					const cur = queue.shift();
					const node = byId[cur];
					const nextDepth = depth[cur] + 1;
					(node && node.next || []).forEach(function (target) {
						if (!byId[target]) return;
						if (depth[target] === undefined) {
							depth[target] = nextDepth;
							queue.push(target);
						}
					});
				}
				let maxDepth = 0;
				Object.keys(depth).forEach(function (id) { if (depth[id] > maxDepth) maxDepth = depth[id]; });
				list.forEach(function (n) {
					if (depth[n.id] === undefined) depth[n.id] = maxDepth + 1;
				});

				const layers = [];
				list.forEach(function (n) {
					const d = depth[n.id];
					if (!layers[d]) layers[d] = [];
					layers[d].push(n);
				});
				const compactLayers = layers.filter(Boolean);
				const maxCols = compactLayers.reduce(function (acc, row) { return Math.max(acc, row.length); }, 1);
				const innerW = maxCols * NODE_W + Math.max(0, maxCols - 1) * COL_GAP;
				const width = innerW + PAD_X * 2;
				const height = compactLayers.length * NODE_H + Math.max(0, compactLayers.length - 1) * ROW_GAP + PAD_Y * 2;

				const positions = Object.create(null);
				compactLayers.forEach(function (row, rowIndex) {
					const rowW = row.length * NODE_W + Math.max(0, row.length - 1) * COL_GAP;
					const offsetX = PAD_X + (innerW - rowW) / 2;
					const y = PAD_Y + rowIndex * (NODE_H + ROW_GAP);
					row.forEach(function (node, colIndex) {
						positions[node.id] = {
							x: Math.round(offsetX + colIndex * (NODE_W + COL_GAP)),
							y: Math.round(y),
							row: rowIndex,
							col: colIndex
						};
					});
				});

				const edges = [];
				list.forEach(function (node) {
					const fromPos = positions[node.id];
					if (!fromPos) return;
					(node.next || []).forEach(function (targetId) {
						const toPos = positions[targetId];
						if (!toPos) return;
						edges.push({ from: node.id, to: targetId, fromPos: fromPos, toPos: toPos });
					});
				});
				return { width: width, height: height, positions: positions, edges: edges };
			}

			function buildEdgePath(edge) {
				const fp = edge.fromPos;
				const tp = edge.toPos;
				const x1 = fp.x + NODE_W / 2;
				const y1 = fp.y + NODE_H;
				const x2 = tp.x + NODE_W / 2;
				const y2 = tp.y;
				if (tp.row > fp.row) {
					const dy = Math.max(24, (y2 - y1) * 0.55);
					return "M " + x1 + " " + y1 + " C " + x1 + " " + (y1 + dy) + ", " + x2 + " " + (y2 - dy) + ", " + x2 + " " + y2;
				}
				// Back-edge or same-row edge: route around the right flank smoothly.
				const sx = fp.x + NODE_W;
				const sy = fp.y + NODE_H / 2;
				const tx = tp.x + NODE_W;
				const ty = tp.y + NODE_H / 2;
				const bulge = Math.max(sx, tx) + 34;
				return "M " + sx + " " + sy + " C " + bulge + " " + sy + ", " + bulge + " " + ty + ", " + tx + " " + ty;
			}

			function StoryGraphEntryCard(props) {
				const h = React.createElement;
				const entry = props.entry;
				const kind = entryKindMeta(entry.kind);
				const content = String(entry.content || "");
				const isLong = content.length > 420;
				const [expanded, setExpanded] = React.useState(!isLong);
				const shown = expanded || !isLong ? content : content.slice(0, 420) + "…";
				return h("article", { className: "dsh-sg-entry" + (entry.enabled ? "" : " is-disabled") },
					h("header", { className: "dsh-sg-entry-head" },
						h("div", { className: "dsh-sg-entry-title-row" },
							h("span", { className: "dsh-sg-kind-pill " + kind.cls }, kind.label),
							h("strong", { className: "dsh-sg-entry-title" }, entry.title),
							!entry.enabled ? h("span", { className: "dsh-sg-tag" }, (globalThis.__dshTavernT?.("storyGraphPanel.0fe5a98e") ?? "已禁用")) : null
						),
						props.sourceLabel ? h("span", { className: "dsh-sg-entry-source" }, props.sourceLabel) : null
					),
					entry.keys && entry.keys.length
						? h("div", { className: "dsh-sg-entry-keys" },
							h("span", { className: "dsh-sg-key-label" }, (globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词")),
							entry.keys.map(function (k, idx) {
								return h("span", { key: idx, className: "dsh-sg-key-chip" }, k);
							})
						)
						: null,
					h("pre", { className: "dsh-sg-entry-body" + (entry.kind === "initvar" || entry.kind === "mvu_update" ? " is-code" : "") },
						shown || (globalThis.__dshTavernT?.("storyGraphPanel.4772bc1f") ?? "（空内容）")
					),
					isLong ? h("button", {
						type: "button",
						className: "dsh-sg-expand-btn",
						onClick: function () { setExpanded(function (v) { return !v; }); }
					}, expanded ? (globalThis.__dshTavernT?.("storyGraphPanel.460c6a77") ?? "收起内容") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.89b1cf44", { p0: content.length }) : ("展开全文（" + content.length + " 字）"))) : null
				);
			}

			function StoryGraphPanelTab(props) {
				const h = React.createElement;
				const sessionId = props.scope && props.scope.sessionId ? props.scope.sessionId : "";
				const requestedCardPath = props.tab && props.tab.meta && typeof props.tab.meta.cardPath === "string" ? props.tab.meta.cardPath : "";
				const liveState = useLiveTavernView(sessionId);
				const liveView = liveState && liveState.view ? liveState.view : null;
				const liveRevision = liveView ? (liveView.revision || liveView.storageRevision || (liveView.messages && liveView.messages.length) || 0) : 0;
				const liveBusy = Boolean(liveView && (liveView.running || (liveView.activity && liveView.activity.busy) || liveView.regenInProgress));

				const [catalog, setCatalog] = React.useState([]);
				const [liveGraph, setLiveGraph] = React.useState(null);
				const [staticGraph, setStaticGraph] = React.useState(null);
				// mode: "live" (current session) or "card" (specific cardPath preview)
				const [viewCardPath, setViewCardPath] = React.useState(requestedCardPath || "");
				const [loading, setLoading] = React.useState(true);
				const [error, setError] = React.useState("");

				// Selection: "__global__" or a node id
				const [selectedId, setSelectedId] = React.useState("");
				const [inspectorTab, setInspectorTab] = React.useState("worldbook");
				const [bookScope, setBookScope] = React.useState("stage"); // "stage" | "effective"
				const [entryFilter, setEntryFilter] = React.useState("all");
				const [entryQuery, setEntryQuery] = React.useState("");

				const [switchingId, setSwitchingId] = React.useState("");
				const [gateInput, setGateInput] = React.useState("");
				const [gateTesting, setGateTesting] = React.useState(false);
				const [gateResult, setGateResult] = React.useState(null);
				const [actionError, setActionError] = React.useState("");
				const [refreshNonce, setRefreshNonce] = React.useState(0);

				// Sync requested cardPath from tab.meta (e.g. clicking "打开剧情图面板" from 人物卡详情 or 酒馆状态).
				React.useEffect(function () {
					if (props.tab && props.tab.meta && typeof props.tab.meta.cardPath === "string") {
						setViewCardPath(props.tab.meta.cardPath);
						if (props.ctx && props.ctx.betterSidebar && props.tab.id) {
							props.ctx.betterSidebar.updateTab(props.tab.id, { meta: null });
						}
					} else if (props.tab && props.tab.meta && props.tab.meta.mode === "live") {
						setViewCardPath("");
						if (props.ctx && props.ctx.betterSidebar && props.tab.id) {
							props.ctx.betterSidebar.updateTab(props.tab.id, { meta: null });
						}
					}
				}, [props.tab && props.tab.meta]);

				// Load catalog + live session graph + static card graph.
				React.useEffect(function () {
					let alive = true;
					setLoading(true);
					setError("");
					const livePromise = sessionId
						? rpc("getStoryGraphState", { sessionId: sessionId }).then(function (r) { return r && r.storyGraph ? r.storyGraph : null; }, function () { return null; })
						: Promise.resolve(null);
					const catalogPromise = rpc("listStoryGraphCards", {}).then(function (r) { return r && Array.isArray(r.cards) ? r.cards : []; }, function () { return []; });
					Promise.all([livePromise, catalogPromise]).then(function (results) {
						if (!alive) return;
						const live = results[0];
						const cards = results[1];
						setLiveGraph(live);
						setCatalog(cards);

						// Decide which card to show in static mode if live is absent or user explicitly chose another card.
						const wantStaticPath = viewCardPath && (!live || live.cardPath !== viewCardPath)
							? viewCardPath
							: (!live && cards.length ? cards[0].cardPath : "");

						if (wantStaticPath) {
							return rpc("getCardStoryGraph", { path: wantStaticPath }).then(function (r) {
								if (!alive) return;
								setStaticGraph(r && r.storyGraph ? r.storyGraph : null);
								setLoading(false);
							}, function (err) {
								if (!alive) return;
								setStaticGraph(null);
								setError(String(err && err.message || err));
								setLoading(false);
							});
						}
						setStaticGraph(null);
						setLoading(false);
					}, function (err) {
						if (!alive) return;
						setError(String(err && err.message || err));
						setLoading(false);
					});
					return function () { alive = false; };
				}, [sessionId, liveRevision, viewCardPath, refreshNonce]);

				React.useEffect(function () {
					function onDataChanged(event) {
						if (tavernDataChangeAffects(event, ["cards", "worldbooks", "sessions"])) {
							setRefreshNonce(function (n) { return n + 1; });
						}
					}
					window.addEventListener("dsh-tavern-data-changed", onDataChanged);
					return function () { window.removeEventListener("dsh-tavern-data-changed", onDataChanged); };
				}, []);

				const isLiveMode = Boolean(liveGraph && (!viewCardPath || viewCardPath === liveGraph.cardPath));
				const activeGraph = isLiveMode ? liveGraph : staticGraph;
				const nodes = React.useMemo(function () {
					if (!activeGraph) return [];
					return isLiveMode ? (activeGraph.nodesDetail || []) : (activeGraph.nodes || []);
				}, [activeGraph, isLiveMode]);

				// Keep selectedId valid whenever graph changes.
				React.useEffect(function () {
					if (!activeGraph || !nodes.length) { setSelectedId(""); return; }
					if (selectedId === "__global__") return;
					if (selectedId && nodes.some(function (n) { return n.id === selectedId; })) return;
					if (isLiveMode && activeGraph.currentNode) setSelectedId(activeGraph.currentNode.id);
					else setSelectedId(activeGraph.entryNodeId || nodes[0].id);
				}, [activeGraph && activeGraph.id, activeGraph && activeGraph.cardPath, isLiveMode, nodes.length]);

				const nodeById = React.useMemo(function () {
					const map = Object.create(null);
					nodes.forEach(function (n) { map[n.id] = n; });
					return map;
				}, [nodes]);

				const incomingById = React.useMemo(function () {
					const map = Object.create(null);
					nodes.forEach(function (n) { map[n.id] = []; });
					nodes.forEach(function (n) {
						(n.next || []).forEach(function (target) {
							if (map[target]) map[target].push(n);
						});
					});
					return map;
				}, [nodes]);

				const graphLayout = React.useMemo(function () {
					return layoutStoryGraph(nodes, activeGraph && activeGraph.entryNodeId);
				}, [nodes, activeGraph && activeGraph.entryNodeId]);

				async function handleSwitchNode(targetNodeId) {
					if (!isLiveMode || !sessionId || !targetNodeId || switchingId || liveBusy) return;
					if (liveGraph && liveGraph.currentNode && liveGraph.currentNode.id === targetNodeId) return;
					setSwitchingId(targetNodeId);
					setActionError("");
					setGateResult(null);
					try {
						const res = await rpc("switchStoryGraphNode", { sessionId: sessionId, nodeId: targetNodeId });
						if (res && res.storyGraph) {
							setLiveGraph(res.storyGraph);
							setSelectedId(targetNodeId);
						}
						liveTavernView.invalidate(sessionId);
					} catch (err) {
						setActionError(String(err && err.message || err));
					} finally {
						setSwitchingId("");
					}
				}

				async function handleTestGate() {
					const text = String(gateInput || "").trim();
					if (!isLiveMode || !sessionId || !text || gateTesting || liveBusy) return;
					setGateTesting(true);
					setActionError("");
					setGateResult(null);
					try {
						const res = await rpc("testStoryGraphGate", { sessionId: sessionId, userText: text });
						setGateResult(res || null);
					} catch (err) {
						setActionError(String(err && err.message || err));
					} finally {
						setGateTesting(false);
					}
				}

				const panels = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.SessionPanels;
				const kit = panels && tavernModernUi.UI;
				if (panels && !activeGraph) return h(panels.GraphStatus, {
					loading, error, openCard: () => props.openCard(""), refresh: () => setRefreshNonce(n => n + 1)
				});
				if (loading && !activeGraph) {
					return h("div", { className: "fork-tab-scroll dsh-sg-panel" },
						h("div", { className: "dsh-sg-empty" }, h(Spinner, null), h("span", null, (globalThis.__dshTavernT?.("storyGraphPanel.7c4e8dcf") ?? "正在读取剧情图…")))
					);
				}

				if (!activeGraph) {
					return h("div", { className: "fork-tab-scroll dsh-sg-panel" },
						h("div", { className: "dsh-sg-empty" },
							h("h3", null, (globalThis.__dshTavernT?.("storyGraphPanel.86c13fe4") ?? "暂无剧情图人物卡")),
							h("p", null, (globalThis.__dshTavernT?.("storyGraphPanel.766b5f5a") ?? "当前会话与人物卡库中还没有包含多阶段剧情图（x_dsh_story_graph）的卡片。导入支持剧情图的 .dshcard 后，这里会完整呈现阶段有向图、全局与各阶段世界书、准入条件与门控调试。")),
							h("button", {
								type: "button",
								className: "dsh-tavern-btn",
								onClick: function () { props.openCard(""); }
							}, (globalThis.__dshTavernT?.("storyGraphPanel.8b4810c0") ?? "前往人物卡库 ↗"))
						)
					);
				}

				const currentId = isLiveMode && liveGraph.currentNode ? liveGraph.currentNode.id : "";
				const visitedSet = new Set(isLiveMode ? (liveGraph.visitedNodes || []).map(function (n) { return n.id; }) : []);
				const candidateMap = Object.create(null);
				if (isLiveMode) {
					(liveGraph.nextCandidates || []).forEach(function (c) { candidateMap[c.nodeId] = c; });
				}
				const traversedEdgeSet = new Set();
				if (isLiveMode) {
					(liveGraph.transitions || []).forEach(function (t) { traversedEdgeSet.add(t.from + "->" + t.to); });
				}
				const globalBooks = activeGraph.globalWorldbooks || [];
				const globalEntryCount = globalBooks.reduce(function (acc, b) { return acc + (b.entryCount || 0); }, 0);
				const selectedNode = selectedId && selectedId !== "__global__" ? nodeById[selectedId] : null;
				const isGlobalSelected = selectedId === "__global__" || !selectedNode;

				// Build entries list for the WorldBook tab.
				function collectEntries() {
					const items = [];
					if (isGlobalSelected) {
						globalBooks.forEach(function (book) {
							(book.entries || []).forEach(function (entry) {
								items.push({ entry: entry, sourceLabel: (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.651dd0ad", { p0: book.name }) : ("全局 · " + book.name)) });
							});
						});
					} else {
						if (bookScope === "effective") {
							globalBooks.forEach(function (book) {
								(book.entries || []).forEach(function (entry) {
									items.push({ entry: entry, sourceLabel: (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.651dd0ad", { p0: book.name }) : ("全局 · " + book.name)) });
								});
							});
						}
						if (selectedNode && selectedNode.worldbook) {
							(selectedNode.worldbook.entries || []).forEach(function (entry) {
								items.push({ entry: entry, sourceLabel: (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.3082207f", { p0: selectedNode.worldbook.name }) : ("阶段 · " + selectedNode.worldbook.name)) });
							});
						}
					}
					const needle = String(entryQuery || "").trim().toLocaleLowerCase();
					return items.filter(function (item) {
						const e = item.entry;
						if (entryFilter !== "all" && e.kind !== entryFilter) return false;
						if (!needle) return true;
						return [e.title, e.content, (e.keys || []).join(" "), item.sourceLabel].join("\n").toLocaleLowerCase().includes(needle);
					});
				}
				const visibleEntries = collectEntries();

				const cardSelectValue = isLiveMode ? "__live__" : (activeGraph.cardPath || "");
				const headerControls = h(kit?.Inline || "div", kit ? { gap: 8 } : { className: "dsh-sg-header-actions" },
					(catalog.length > 1 || (liveGraph && catalog.some(function (c) { return c.cardPath !== liveGraph.cardPath; })))
						? h(InlineMenu, {
							controlClassName: "dsh-sg-select",
							value: cardSelectValue,
							name: (globalThis.__dshTavernT?.("storyGraphPanel.5665f6dc") ?? "选择要查看的剧情图"),
							options: [
								...(liveGraph ? [{ value: "__live__", label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.eb2b8e41", { p0: liveGraph.cardName || liveGraph.title }) : ("本局实况：" + (liveGraph.cardName || liveGraph.title))) }] : []),
								...catalog.filter(c => c.cardPath !== liveGraph?.cardPath).map(c => ({ value: c.cardPath, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.760251f9", { p0: c.cardName, p1: c.nodeCount }) : ("预览卡片：" + c.cardName + "（" + c.nodeCount + " 阶段）")) }))
							],
							onCommit: function (v) {
								setGateResult(null);
								setActionError("");
								setSelectedId("");
								setViewCardPath(v === "__live__" ? "" : v);
							}
						},
							liveGraph ? h("option", { value: "__live__" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.eb2b8e41", { p0: liveGraph.cardName || liveGraph.title }) : ("本局实况：" + (liveGraph.cardName || liveGraph.title)))) : null,
							catalog.map(function (c) {
								if (liveGraph && c.cardPath === liveGraph.cardPath) return null;
								return h("option", { key: c.cardPath, value: c.cardPath }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.760251f9", { p0: c.cardName, p1: c.nodeCount }) : ("预览卡片：" + c.cardName + "（" + c.nodeCount + " 阶段）")));
							})
						)
						: null,
					activeGraph.cardPath ? h(kit?.Button || "button", { ...(kit ? { size: "sm" } : {}),
						type: "button",
						className: "dsh-tavern-btn",
						onClick: function () { props.openCard(activeGraph.cardPath); }
					}, (globalThis.__dshTavernT?.("common.38ec06f9") ?? "打开人物卡 ↗")) : null,
					h(kit?.Button || "button", { ...(kit ? { size: "sm" } : {}),
						type: "button",
						className: "dsh-tavern-btn",
						title: (globalThis.__dshTavernT?.("storyGraphPanel.05e28527") ?? "刷新剧情图"),
						onClick: function () { setRefreshNonce(function (n) { return n + 1; }); }
					}, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"))
				);

				return h(panels?.SessionPage || "div", panels ? null : { className: "fork-tab-scroll dsh-sg-panel" },
					h(kit?.Stack || "div", kit ? { gap: 12 } : { className: "dsh-sg-shell" },
						// 1. Header
						panels ? h(panels.GraphHeader, {
							title: activeGraph.title || (globalThis.__dshTavernT?.("common.77141e85") ?? "剧情图"),
							mode: isLiveMode ? (globalThis.__dshTavernT?.("storyGraphPanel.a1e43705") ?? "游玩实况") : (globalThis.__dshTavernT?.("storyGraphPanel.0b91a763") ?? "卡片预览"),
							summary: (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.5a52c74d", { p0: (activeGraph.cardName ? activeGraph.cardName + " · " : "")
									+ nodes.length, p1: globalBooks.length, p2: nodes.filter(function (n) { return Boolean(n.worldbook); }).length }) : ((activeGraph.cardName ? activeGraph.cardName + " · " : "")
									+ nodes.length + " 个阶段 · 全局 " + globalBooks.length + " 本 + 阶段 " + nodes.filter(function (n) { return Boolean(n.worldbook); }).length + " 本世界书"))
						}, headerControls) : h("header", { className: "dsh-sg-header" },
							h("div", { className: "dsh-sg-header-main" },
								h("div", { className: "dsh-sg-title-line" },
									h("h2", null, activeGraph.title || (globalThis.__dshTavernT?.("common.77141e85") ?? "剧情图")),
									h("span", { className: "dsh-sg-mode-badge " + (isLiveMode ? "is-live" : "is-preview") },
										isLiveMode ? (globalThis.__dshTavernT?.("storyGraphPanel.a1e43705") ?? "游玩实况") : (globalThis.__dshTavernT?.("storyGraphPanel.0b91a763") ?? "卡片预览")
									)
								),
								h("div", { className: "dsh-sg-subtitle" },
									(globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.5a52c74d", { p0: (activeGraph.cardName ? activeGraph.cardName + " · " : "")
									+ nodes.length, p1: globalBooks.length, p2: nodes.filter(function (n) { return Boolean(n.worldbook); }).length }) : ((activeGraph.cardName ? activeGraph.cardName + " · " : "")
									+ nodes.length + " 个阶段 · 全局 " + globalBooks.length + " 本 + 阶段 " + nodes.filter(function (n) { return Boolean(n.worldbook); }).length + " 本世界书"))
								)
							),
							headerControls
						),

						error ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, error)) : null,
						actionError ? h("div", { className: "fork-status-alert", "data-kind": "error" }, h("span", null, actionError)) : null,

						// 2. Live status bar
						isLiveMode ? h("section", { className: "dsh-sg-live-bar" },
							h("div", { className: "dsh-sg-live-row" },
								h("span", { className: "dsh-sg-live-label" }, (globalThis.__dshTavernT?.("storyGraphPanel.0a2489f6") ?? "当前阶段")),
								h("button", {
									type: "button",
									className: "dsh-sg-current-pill",
									onClick: function () { setSelectedId(currentId); }
								},
									h("span", { className: "dsh-sg-dot" }),
									liveGraph.currentNode.title,
									h("code", null, currentId)
								),
								h("span", { className: "dsh-sg-live-stat" },
									(globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.abc28060", { p0: visitedSet.size, p1: nodes.length }) : ("已访问 " + visitedSet.size + "/" + nodes.length + " 阶段"))
								)
							),
							(liveGraph.visitedNodes || []).length > 1
								? h("div", { className: "dsh-sg-trail" },
									h("span", { className: "dsh-sg-trail-label" }, (globalThis.__dshTavernT?.("common.e25bf060") ?? "轨迹：")),
									liveGraph.visitedNodes.map(function (vn, idx) {
										return h(React.Fragment, { key: vn.id + ":" + idx },
											idx > 0 ? h("span", { className: "dsh-sg-trail-arrow" }, "→") : null,
											h("button", {
												type: "button",
												className: "dsh-sg-trail-chip" + (vn.id === selectedId ? " is-active" : ""),
												onClick: function () { setSelectedId(vn.id); }
											}, vn.title)
										);
									})
								)
								: null
						) : null,

						// 3. Visual Directed Graph Map
						h("section", { className: "dsh-sg-map-section" },
							h("div", { className: "dsh-sg-map-bar" },
								h("div", { className: "dsh-sg-map-title" },
									h("strong", null, (globalThis.__dshTavernT?.("storyGraphPanel.9303fac0") ?? "阶段图谱")),
									h("span", { className: "dsh-sg-map-hint" }, (globalThis.__dshTavernT?.("storyGraphPanel.6833fbe4") ?? "点击任意节点查看其世界书与准入条件"))
								),
								h("button", {
									type: "button",
									className: "dsh-sg-global-pill" + (isGlobalSelected ? " is-selected" : ""),
									onClick: function () { setSelectedId("__global__"); setInspectorTab("worldbook"); }
								}, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.bc2de5aa", { p0: globalBooks.length, p1: globalEntryCount }) : ("全局世界书（" + globalBooks.length + " 本 · " + globalEntryCount + " 条）")))
							),
							h("div", { className: "dsh-sg-graph-viewport" },
								h("div", {
									className: "dsh-sg-graph-stage",
									// Keep the SVG and nodes on the same horizontal scale. Wide branching maps still pan.
									style: { width: "100%", maxWidth: graphLayout.width, minWidth: Math.round(graphLayout.width * 0.64), height: graphLayout.height }
								},
									h("svg", {
										className: "dsh-sg-graph-svg",
										width: "100%", preserveAspectRatio: "none",
										height: graphLayout.height,
										viewBox: "0 0 " + graphLayout.width + " " + graphLayout.height,
										"aria-hidden": true
									},
										h("defs", null,
											h("marker", { id: "dsh-sg-arrow-muted", viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse" },
												h("path", { d: "M 0 1.5 L 8.5 5 L 0 8.5 z", fill: "currentColor", opacity: "0.45" })
											),
											h("marker", { id: "dsh-sg-arrow-accent", viewBox: "0 0 10 10", refX: "8", refY: "5", markerWidth: "6", markerHeight: "6", orient: "auto-start-reverse" },
												h("path", { d: "M 0 1.5 L 8.5 5 L 0 8.5 z", fill: "var(--dsh-tavern-accent, currentColor)" })
											)
										),
										graphLayout.edges.map(function (edge, idx) {
											const isTraversed = traversedEdgeSet.has(edge.from + "->" + edge.to);
											const isCandidateEdge = isLiveMode && edge.from === currentId;
											const cls = "dsh-sg-edge" + (isTraversed ? " is-traversed" : isCandidateEdge ? " is-candidate" : "");
											return h("path", {
												key: edge.from + "->" + edge.to + ":" + idx,
												d: buildEdgePath(edge),
												className: cls,
												markerEnd: isTraversed || isCandidateEdge ? "url(#dsh-sg-arrow-accent)" : "url(#dsh-sg-arrow-muted)"
											});
										})
									),
									nodes.map(function (node) {
										const pos = graphLayout.positions[node.id];
										if (!pos) return null;
										const isCurrent = isLiveMode && node.id === currentId;
										const isVisited = isLiveMode && visitedSet.has(node.id);
										const isCandidate = isLiveMode && Boolean(candidateMap[node.id]);
										const isSelected = !isGlobalSelected && selectedId === node.id;
										const hasInitVar = Boolean(node.worldbook && (node.worldbook.entries || []).some(function (e) { return e.kind === "initvar"; }));
										const entryCount = node.worldbook ? node.worldbook.entryCount : 0;
										const cls = [
											"dsh-sg-node",
											isSelected ? "is-selected" : "",
											isCurrent ? "is-current" : isVisited ? "is-visited" : isCandidate ? "is-candidate" : (isLiveMode ? "is-locked" : "")
										].filter(Boolean).join(" ");
										return h("button", {
											key: node.id,
											type: "button",
											className: cls,
											style: { left: (100 * pos.x / graphLayout.width) + "%", top: pos.y, width: (100 * NODE_W / graphLayout.width) + "%", height: NODE_H },
											onClick: function () { setSelectedId(node.id); }
										},
											h("div", { className: "dsh-sg-node-top" },
												h("span", { className: "dsh-sg-node-title" }, node.title),
												isCurrent ? h("span", { className: "dsh-sg-node-badge is-current" }, (globalThis.__dshTavernT?.("common.25e74dce") ?? "当前"))
													: isCandidate ? h("span", { className: "dsh-sg-node-badge is-candidate" }, (globalThis.__dshTavernT?.("storyGraphPanel.0461e4db") ?? "候选"))
													: isVisited ? h("span", { className: "dsh-sg-node-badge is-visited" }, (globalThis.__dshTavernT?.("storyGraphPanel.7d24d448") ?? "已访"))
													: node.isEntry ? h("span", { className: "dsh-sg-node-badge" }, (globalThis.__dshTavernT?.("storyGraphPanel.38e9cd1f") ?? "入口"))
													: node.isTerminal ? h("span", { className: "dsh-sg-node-badge" }, (globalThis.__dshTavernT?.("storyGraphPanel.2d2208e3") ?? "终局")) : null
											),
											h("div", { className: "dsh-sg-node-meta" },
												h("code", null, node.id),
												h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.4d2ff4f9", { p0: entryCount, p1: hasInitVar ? " · initvar" : "" }) : (entryCount + " 条" + (hasInitVar ? " · initvar" : ""))))
											)
										);
									})
								)
							)
						),

						// 4. Focused Stage / Global Inspector
						h("section", { className: "dsh-sg-inspector" },
							h("header", { className: "dsh-sg-inspector-head" },
								h("div", { className: "dsh-sg-inspector-title-group" },
									h("h3", null, isGlobalSelected ? (globalThis.__dshTavernT?.("storyGraphPanel.35ac2a64") ?? "全局世界书（所有阶段常驻）") : selectedNode.title),
									!isGlobalSelected ? h("div", { className: "dsh-sg-inspector-badges" },
										h("code", null, selectedNode.id),
										selectedNode.isEntry ? h("span", { className: "dsh-sg-tag" }, (globalThis.__dshTavernT?.("storyGraphPanel.71d13d45") ?? "入口阶段")) : null,
										selectedNode.isTerminal ? h("span", { className: "dsh-sg-tag" }, (globalThis.__dshTavernT?.("storyGraphPanel.ccd6217f") ?? "终局阶段")) : null,
										isLiveMode && selectedNode.id === currentId ? h("span", { className: "dsh-sg-tag is-accent" }, (globalThis.__dshTavernT?.("storyGraphPanel.b64406b8") ?? "当前生效中")) : null,
										isLiveMode && candidateMap[selectedNode.id] ? h("span", { className: "dsh-sg-tag is-candidate" }, (globalThis.__dshTavernT?.("storyGraphPanel.c6a68262") ?? "候选后继")) : null
									) : h("div", { className: "dsh-sg-inspector-badges" },
										h("span", { className: "dsh-sg-tag" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.27ce05cf", { p0: globalBooks.length, p1: globalEntryCount }) : (globalBooks.length + " 本世界书 · " + globalEntryCount + " 条目")))
									)
								),
								!isGlobalSelected && isLiveMode && selectedNode.id !== currentId
									? h(kit?.Button || "button", { ...(kit ? { size: "sm" } : {}),
										type: "button",
										className: "dsh-tavern-btn dsh-sg-switch-btn",
										disabled: Boolean(switchingId) || liveBusy,
										onClick: function () { handleSwitchNode(selectedNode.id); }
									}, switchingId === selectedNode.id ? (globalThis.__dshTavernT?.("storyGraphPanel.717bbfb3") ?? "切换中…") : (globalThis.__dshTavernT?.("storyGraphPanel.765575f5") ?? "切换到此阶段"))
									: null
							),

							// Sub-tabs
							h("div", { className: "dsh-sg-tabs", role: "tablist" },
								h("button", {
									type: "button",
									role: "tab",
									"aria-selected": inspectorTab === "worldbook",
									className: "dsh-sg-tab" + (inspectorTab === "worldbook" ? " is-active" : ""),
									onClick: function () { setInspectorTab("worldbook"); }
								}, (globalThis.__dshTavernT?.("storyGraphPanel.865e6a32") ?? "世界书内容")),
								!isGlobalSelected ? h("button", {
									type: "button",
									role: "tab",
									"aria-selected": inspectorTab === "flow",
									className: "dsh-sg-tab" + (inspectorTab === "flow" ? " is-active" : ""),
									onClick: function () { setInspectorTab("flow"); }
								}, (globalThis.__dshTavernT?.("storyGraphPanel.849a5a08") ?? "准入条件与流向")) : null,
								isLiveMode ? h("button", {
									type: "button",
									role: "tab",
									"aria-selected": inspectorTab === "debug",
									className: "dsh-sg-tab" + (inspectorTab === "debug" ? " is-active" : ""),
									onClick: function () { setInspectorTab("debug"); }
								}, (globalThis.__dshTavernT?.("storyGraphPanel.f1328fac") ?? "门控调试与日志")) : null
							),

							// Tab 1: WorldBook Content
							inspectorTab === "worldbook" ? h("div", { className: "dsh-sg-tab-body" },
								h("div", { className: "dsh-sg-wb-toolbar" },
									!isGlobalSelected ? h("div", { className: "dsh-sg-segmented" },
										h("button", {
											type: "button",
											className: bookScope === "stage" ? "is-active" : "",
											onClick: function () { setBookScope("stage"); }
										}, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.7b21af16", { p0: selectedNode.worldbook ? selectedNode.worldbook.entryCount : 0 }) : ("本阶段世界书（" + (selectedNode.worldbook ? selectedNode.worldbook.entryCount : 0) + "）"))),
										h("button", {
											type: "button",
											className: bookScope === "effective" ? "is-active" : "",
											onClick: function () { setBookScope("effective"); }
										}, (globalThis.__dshTavernT?.("storyGraphPanel.17cb401a") ?? "本阶段完整生效（全局 + 阶段）"))
									) : null,
									h("div", { className: "dsh-sg-filter-row" },
										[["all", (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")], ["constant", (globalThis.__dshTavernT?.("common.08a4dc38") ?? "常驻")], ["keyword", (globalThis.__dshTavernT?.("storyGraphPanel.cc1b21e8") ?? "关键词")], ["initvar", "[initvar]"], ["mvu_update", "[mvu_update]"]].map(function (pair) {
											return h("button", {
												key: pair[0],
												type: "button",
												className: "dsh-sg-filter-chip" + (entryFilter === pair[0] ? " is-active" : ""),
												onClick: function () { setEntryFilter(pair[0]); }
											}, pair[1]);
										}),
										h(SearchBox, {
											bare: true,
											inputClassName: "dsh-sg-search",
											value: entryQuery,
											label: (globalThis.__dshTavernT?.("storyGraphPanel.161909ad") ?? "搜索条目标题、关键词或正文…"),
											onChange: setEntryQuery
										})
									)
								),
								!isGlobalSelected && selectedNode.worldbook
									? h("div", { className: "dsh-sg-book-path" }, (globalThis.__dshTavernT?.("storyGraphPanel.7e3ccecc") ?? "来源文件："), h("code", null, selectedNode.worldbook.path))
									: null,
								visibleEntries.length
									? h("div", { className: "dsh-sg-entry-list" },
										visibleEntries.map(function (item, idx) {
											return h(StoryGraphEntryCard, {
												key: (item.sourceLabel || "") + ":" + String(item.entry.uid ?? idx),
												entry: item.entry,
												sourceLabel: isGlobalSelected || bookScope === "effective" ? item.sourceLabel : ""
											});
										})
									)
									: h("div", { className: "dsh-sg-empty-inline" }, (globalThis.__dshTavernT?.("storyGraphPanel.043f90fa") ?? "当前筛选条件下没有世界书条目。"))
							) : null,

							// Tab 2: Entry Conditions & Flow
							inspectorTab === "flow" && !isGlobalSelected ? (function () {
								const conds = selectedNode.entry && selectedNode.entry.conditions ? selectedNode.entry.conditions : [];
								const liveCand = isLiveMode ? candidateMap[selectedNode.id] : null;
								const liveCondSat = Object.create(null);
								if (liveCand) (liveCand.conditions || []).forEach(function (c) { liveCondSat[c.id] = c.satisfied; });
								const incoming = incomingById[selectedNode.id] || [];
								const outgoing = (selectedNode.next || []).map(function (id) { return nodeById[id]; }).filter(Boolean);
								return h("div", { className: "dsh-sg-tab-body dsh-sg-flow-body" },
									h("div", { className: "dsh-sg-block" },
										h("h4", null, (globalThis.__dshTavernT?.("storyGraphPanel.23004424") ?? "进入本阶段的条件") + (conds.length ? "（" + (selectedNode.entry.mode === "all" ? (globalThis.__dshTavernT?.("storyGraphPanel.b7c3a486") ?? "全部满足") : (globalThis.__dshTavernT?.("storyGraphPanel.56ffc8c3") ?? "任一满足")) + "）" : "")),
										conds.length
											? h("ul", { className: "dsh-sg-cond-list" },
												conds.map(function (c) {
													const satisfied = liveCand ? Boolean(liveCondSat[c.id]) : (isLiveMode && visitedSet.has(selectedNode.id));
													return h("li", { key: c.id, className: "dsh-sg-cond-item" + (satisfied ? " is-satisfied" : "") },
														h("span", { className: "dsh-sg-cond-mark" }, satisfied ? "✓" : "○"),
														h("code", null, c.id),
														h("span", null, c.text)
													);
												})
											)
											: h("p", { className: "dsh-sg-muted" }, selectedNode.isEntry ? (globalThis.__dshTavernT?.("storyGraphPanel.9d851e8e") ?? "这是入口阶段，开局自动进入，无需准入条件。") : (globalThis.__dshTavernT?.("storyGraphPanel.8ed39184") ?? "无进入条件。"))
									),
									h("div", { className: "dsh-sg-block" },
										h("h4", null, (globalThis.__dshTavernT?.("storyGraphPanel.6e4726f6") ?? "前驱阶段（从哪里进入）")),
										incoming.length
											? h("div", { className: "dsh-sg-link-chips" },
												incoming.map(function (n) {
													return h("button", { key: n.id, type: "button", className: "dsh-sg-link-chip", onClick: function () { setSelectedId(n.id); } },
														"← " + n.title + " (" + n.id + ")"
													);
												})
											)
											: h("p", { className: "dsh-sg-muted" }, (globalThis.__dshTavernT?.("storyGraphPanel.c18c8472") ?? "无前驱阶段（入口节点）。"))
									),
									h("div", { className: "dsh-sg-block" },
										h("h4", null, (globalThis.__dshTavernT?.("storyGraphPanel.3c4e4715") ?? "后继分支（可推进到哪些阶段）")),
										outgoing.length
											? h("div", { className: "dsh-sg-branch-list" },
												outgoing.map(function (target) {
													const tConds = target.entry && target.entry.conditions ? target.entry.conditions : [];
													return h("div", { key: target.id, className: "dsh-sg-branch-card" },
														h("div", { className: "dsh-sg-branch-head" },
															h("strong", null, "→ " + target.title),
															h("code", null, target.id),
															h(kit?.Button || "button", { ...(kit ? { size: "sm" } : {}), type: "button", className: "dsh-tavern-btn", onClick: function () { setSelectedId(target.id); } }, (globalThis.__dshTavernT?.("storyGraphPanel.4f1a3e77") ?? "查看该阶段"))
														),
														tConds.length
															? h("div", { className: "dsh-sg-branch-conds" },
																h("span", { className: "dsh-sg-muted" }, (globalThis.__dshTavernT?.("storyGraphPanel.665e2530") ?? "准入（") + (target.entry.mode === "all" ? (globalThis.__dshTavernT?.("storyGraphPanel.b7c3a486") ?? "全部满足") : (globalThis.__dshTavernT?.("storyGraphPanel.56ffc8c3") ?? "任一满足")) + "）："),
																tConds.map(function (c) { return h("div", { key: c.id }, "• [" + c.id + "] " + c.text); })
															)
															: null
													);
												})
											)
											: h("p", { className: "dsh-sg-muted" }, (globalThis.__dshTavernT?.("storyGraphPanel.7903204f") ?? "这是终局阶段，没有后续分支。"))
									),
									activeGraph.gateGuidance ? h("div", { className: "dsh-sg-block" },
										h("h4", null, (globalThis.__dshTavernT?.("storyGraphPanel.878a45cb") ?? "全局门控判定口径")),
										h("p", { className: "dsh-sg-guidance" }, activeGraph.gateGuidance)
									) : null
								);
							})() : null,

							// Tab 3: Live Gate Debugger & Logs
							inspectorTab === "debug" && isLiveMode ? h("div", { className: "dsh-sg-tab-body dsh-sg-debug-body" },
								h("div", { className: "dsh-sg-block" },
									h("h4", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.e73d13b4", { p0: liveGraph.currentNode.title }) : ("当前阶段（" + liveGraph.currentNode.title + "）候选后继进度"))),
									(liveGraph.nextCandidates || []).length
										? liveGraph.nextCandidates.map(function (cand) {
											return h("div", { key: cand.nodeId, className: "dsh-sg-branch-card" },
												h("div", { className: "dsh-sg-branch-head" },
													h("strong", null, cand.title),
													h("span", { className: "dsh-sg-tag" }, cand.mode === "all" ? (globalThis.__dshTavernT?.("storyGraphPanel.b7c3a486") ?? "全部满足") : (globalThis.__dshTavernT?.("storyGraphPanel.56ffc8c3") ?? "任一满足")),
													h(kit?.Button || "button", { ...(kit ? { size: "sm" } : {}),
														type: "button",
														className: "dsh-tavern-btn",
														disabled: Boolean(switchingId) || liveBusy,
														onClick: function () { handleSwitchNode(cand.nodeId); }
													}, switchingId === cand.nodeId ? (globalThis.__dshTavernT?.("storyGraphPanel.717bbfb3") ?? "切换中…") : (globalThis.__dshTavernT?.("storyGraphPanel.ddf41182") ?? "直接切入"))
												),
												h("ul", { className: "dsh-sg-cond-list" },
													(cand.conditions || []).map(function (cond) {
														return h("li", { key: cond.id, className: "dsh-sg-cond-item" + (cond.satisfied ? " is-satisfied" : "") },
															h("span", { className: "dsh-sg-cond-mark" }, cond.satisfied ? "✓" : "○"),
															h("code", null, cond.id),
															h("span", null, cond.text)
														);
													})
												)
											);
										})
										: h("p", { className: "dsh-sg-muted" }, (globalThis.__dshTavernT?.("storyGraphPanel.d85f1331") ?? "当前处于终局阶段，无候选后继。"))
								),
								(liveGraph.nextCandidates || []).length ? h("div", { className: "dsh-sg-block" },
									h("h4", null, (globalThis.__dshTavernT?.("storyGraphPanel.c5030596") ?? "试跑门控（Dry-Run，不修改存档）")),
									h("p", { className: "dsh-sg-muted" }, (globalThis.__dshTavernT?.("storyGraphPanel.b0d1d71d") ?? "输入一句模拟玩家行动，调用后台门控模型查看会命中哪些条件与证据。")),
									h("div", { className: "dsh-sg-gate-form" },
										h(kit?.Textarea || "textarea", {
											className: "dsh-sg-gate-textarea",
											rows: 2,
											value: gateInput,
											disabled: gateTesting || liveBusy,
											placeholder: (globalThis.__dshTavernT?.("storyGraphPanel.71a98007") ?? "例如：我趁女管家转身倒茶时，悄悄推开了西翼书房的门…"),
											onChange: function (e) { setGateInput(e.target.value); }
										}),
										h(kit?.Button || "button", { ...(kit ? { size: "sm" } : {}),
											type: "button",
											className: "dsh-tavern-btn dsh-sg-switch-btn",
											disabled: gateTesting || liveBusy || !gateInput.trim(),
											onClick: handleTestGate
										}, gateTesting ? (globalThis.__dshTavernT?.("storyGraphPanel.553bfe80") ?? "评估中…") : (globalThis.__dshTavernT?.("storyGraphPanel.9f63fc7d") ?? "试跑门控"))
									),
									gateResult ? h("div", { className: "dsh-sg-gate-result" },
										gateResult.error ? h("div", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.546657fc", { p0: gateResult.error }) : ("门控失败：" + gateResult.error)))
											: gateResult.skipped ? h("div", null, (globalThis.__dshTavernT?.("storyGraphPanel.0d7d5bae") ?? "已跳过门控（当前无候选后继）"))
											: h(React.Fragment, null,
												h("div", { className: "dsh-sg-gate-verdict" },
													gateResult.switched
														? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.4e07d6e6", { p0: (nodeById[gateResult.toNodeId] && nodeById[gateResult.toNodeId].title) || gateResult.toNodeId, p1: gateResult.toNodeId }) : ("判定结果：将切换至「" + ((nodeById[gateResult.toNodeId] && nodeById[gateResult.toNodeId].title) || gateResult.toNodeId) + "」(" + gateResult.toNodeId + ")"))
														: (globalThis.__dshTavernT?.("storyGraphPanel.b5f80788") ?? "判定结果：留在当前阶段（未触发切换）")
												),
												(gateResult.matches || []).length
													? gateResult.matches.map(function (m, idx) {
														return h("div", { key: idx, className: "dsh-sg-gate-match" }, "• [" + m.nodeId + " / " + m.conditionId + "] " + m.evidence);
													})
													: h("div", { className: "dsh-sg-muted" }, (globalThis.__dshTavernT?.("storyGraphPanel.428f3b91") ?? "未命中任何条件"))
											)
									) : null
								) : null,
								h("div", { className: "dsh-sg-block" },
									h("h4", null, (globalThis.__dshTavernT?.("storyGraphPanel.d1ed70e8") ?? "最近门控记录与切换历史")),
									liveGraph.lastGate && (liveGraph.lastGate.matches && liveGraph.lastGate.matches.length || liveGraph.lastGate.error)
										? h("div", { className: "dsh-sg-log-box" },
											h("div", { className: "dsh-sg-log-title" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.dc22489d", { p0: liveGraph.lastGate.turn }) : ("第 " + liveGraph.lastGate.turn + " 轮门控："))),
											liveGraph.lastGate.error ? h("div", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.0137c348", { p0: liveGraph.lastGate.error }) : ("降级原因：" + liveGraph.lastGate.error))) : null,
											(liveGraph.lastGate.matches || []).map(function (m, idx) {
												return h("div", { key: idx }, "• [" + m.nodeId + "/" + m.conditionId + "] " + m.evidence);
											})
										)
										: h("p", { className: "dsh-sg-muted" }, (globalThis.__dshTavernT?.("storyGraphPanel.18802090") ?? "本局暂无门控命中记录。")),
									(liveGraph.transitions || []).length
										? h("ul", { className: "dsh-sg-history-list" },
											liveGraph.transitions.slice().reverse().map(function (t, idx) {
												const fromTitle = (nodeById[t.from] && nodeById[t.from].title) || t.from;
												const toTitle = (nodeById[t.to] && nodeById[t.to].title) || t.to;
												return h("li", { key: idx },
													(globalThis.__dshTavernT ? globalThis.__dshTavernT("storyGraphPanel.4766399d", { p0: t.turn }) : ("第 " + t.turn + " 轮：")), fromTitle, " → ", h("strong", null, toTitle),
													"（", t.reason === "manual" ? (globalThis.__dshTavernT?.("storyGraphPanel.0eb9f0d1") ?? "手动切换") : (globalThis.__dshTavernT?.("storyGraphPanel.d40873b6") ?? "自动门控"), "）"
												);
											})
										)
										: null
								)
							) : null
						)
					)
				);
			}

			function register(input) {
				const ctx = input.ctx;
				return ctx.effect(function () {
					let cancelled = false;
					let dispose = null;
					rpc("listStoryGraphCards", {}).then(function (res) {
						if (cancelled || !res || res.enabled !== true) return;
						dispose = registerTab(ctx.betterSidebar, {
							id: "dsh-tavern:story-graph",
							title: (globalThis.__dshTavernT?.("common.77141e85") ?? "剧情图"),
							order: 4,
							single: true,
							component: function (props) {
								return React.createElement(StoryGraphPanelTab, Object.assign({}, props, {
									ctx: ctx,
									openCard: function (cardPath) {
										openTavernSidebarTab(ctx, { type: "dsh-tavern:cards", meta: cardPath ? { cardPath: cardPath } : null }, { sessionId: props.scope.sessionId });
									}
								}));
							}
						});
					}, function () {});
					return function () {
						cancelled = true;
						if (typeof dispose === "function") dispose();
					};
				}, "dsh-tavern: Better Sidebar story graph tab");
			}

			return Object.freeze({ register: register });
		}
		const storyGraphPanelFeature = createStoryGraphPanelFeatureModule();
