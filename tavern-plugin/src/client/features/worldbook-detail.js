		// ==== 世界书库 › one book ====
		// The book's page in the 舞台素材 language, like the card detail page: ‹ name ✎ … ⋯ (导出 · 重命名文件… · 在对话中引用 ·
		// 删除世界书…), then StageSection headings — 设置 (全局生效, 说明), 人物卡 (the cards bound to it: a name opens that card's page in
		// 人物卡库, ✕ unbinds, ＋ binds another), 条目 (search,
		// the lamp filter, the sort (世界书内条目顺序 · 注入顺序 · 标题) and ＋ on one row; groups 常驻 · 非常驻 · 禁用 · 仅后台变量更新, each a windowed list). An entry's lamp is its
		// state (蓝 常驻, 绿 非常驻, 灰 禁用). Every change saves itself when it is left (R17): one entry update per change, the book
		// itself only when an entry is added or deleted; the head says 正在保存… / 已保存.
		// Sorted by 注入顺序 (and not searching) a group's rows reorder (the shared useListReorder: drag, a touch hold then drag,
		// Alt+↑↓; the row menu's 上移 / 下移): a drop writes the entries' 排序 (order) in one update, planPromptOrderMove.
		const WORLD_BOOK_CHANNEL_OPTIONS = [
			{ value: "prefix", label: (globalThis.__dshTavernT?.("worldbookDetail.channelPrefix") ?? "注入头部") },
			{ value: "tail", label: (globalThis.__dshTavernT?.("worldbookDetail.channelTail") ?? "注入尾部") }
		];
		const WORLD_BOOK_CHANNEL_LABELS = {
			prefix: (globalThis.__dshTavernT?.("worldbookDetail.channelPrefix") ?? "注入头部"),
			tail: (globalThis.__dshTavernT?.("worldbookDetail.channelTail") ?? "注入尾部")
		};
		const WORLD_BOOK_CHANNEL_INHERIT = "";
		const WORLD_BOOK_CHANNEL_LOCKED_HINT = (globalThis.__dshTavernT?.("worldbookDetail.channelLockedTailHint") ?? "内容含变量、模板或随机，每轮会变化，仅支持注入尾部。");
		const WORLD_BOOK_CHANNEL_HINTS = {
			prefix: (globalThis.__dshTavernT?.("worldbookDetail.df8efb89") ?? "注入头部：固定设定放这里最省 token，可长期复用前缀缓存，改一次才重建一次。"),
			tail: (globalThis.__dshTavernT?.("worldbookDetail.6f1dde5d") ?? "注入尾部：每轮都贴着最新消息出现，注意力最高；不看触发词、不吃冷却，但同样计入 Token 预算。")
		};
		function worldBookChannelValue(value) {
			return String(value || "") === "tail" ? "tail" : "prefix";
		}
		function wbEstimateTokens(value) {
			const s = value == null ? "" : String(value);
			let ascii = 0, other = 0;
			for (let i = 0; i < s.length; i++) {
				const code = s.charCodeAt(i);
				if (code < 128) ascii++;
				else {
					other++;
					if (code >= 0xD800 && code <= 0xDBFF && i + 1 < s.length) {
						const next = s.charCodeAt(i + 1);
						if (next >= 0xDC00 && next <= 0xDFFF) i++;
					}
				}
			}
			return Math.ceil(ascii / 4 + other * 0.6);
		}
		function wbFormatTokens(value) {
			const n = Math.max(0, Number(value) || 0);
			return n >= 1000 ? (n / 1000).toFixed(1) + "K" : String(n);
		}
		function wbBuildBatchColumns(entries, bookChannel) {
			const fallbackChannel = worldBookChannelValue(bookChannel);
			const prefixRaw = [];
			const tailRaw = [];
			(entries || []).forEach(function (entry, index) {
				if (!entry || entry.constant !== true || isMvuUpdateEntry(entry) || isMvuCodeEntry(entry)) return;
				const lockedToTail = isWorldBookEntryLockedToTail(entry);
				const inherited = entry.channelInherited !== false;
				const effectiveChannel = inherited ? fallbackChannel : worldBookChannelValue(entry.channel);
				const zone = (lockedToTail || effectiveChannel === "tail") ? "tail" : "prefix";
				const item = {
					id: entry.ref,
					entryRef: entry.ref,
					title: worldBookEntryTitle(entry),
					content: String(entry.content || ""),
					enabled: entry.enabled !== false,
					constant: true,
					lockedToTail: lockedToTail,
					channel: effectiveChannel,
					channelInherited: inherited,
					order: Number(entry.order ?? 100),
					displayIndex: Number(entry.displayIndex ?? index),
					position: entry.position,
					depth: entry.depth,
					role: entry.role,
					placementKey: placementKey(entry),
					tokens: wbEstimateTokens(entry.content),
					zone: zone
				};
				if (zone === "prefix") prefixRaw.push(item);
				else tailRaw.push(item);
			});
			return {
				prefix: promptOrder(prefixRaw),
				tail: promptOrder(tailRaw)
			};
		}
		// 单本世界书常驻条目双栏批量调整大窗口（左：注入头部，右：注入尾部）。
		// 支持包含禁用但常驻条目、批量勾选转移、跨栏与同栏拖拽、上下微调、立即自动保存与多步撤销。
		function WorldBookBatchLayoutModal(props) {
			const h = React.createElement, ui = packUi;
			const bookName = props.bookName || (globalThis.__dshTavernT?.("worldbookDetail.b8fa090b") ?? "未命名世界书");
			const cols = wbBuildBatchColumns(props.entries, props.bookChannel);
			const prefix = cols.prefix, tail = cols.tail;
			const [query, setQuery] = React.useState("");
			const [selectedPrefix, setSelectedPrefix] = React.useState(function () { return new Set(); });
			const [selectedTail, setSelectedTail] = React.useState(function () { return new Set(); });
			const [notice, setNotice] = React.useState("");
			const [undoStack, setUndoStack] = React.useState([]);
			const [dragState, setDragState] = React.useState(null);
			const [dropTarget, setDropTarget] = React.useState(null);
			const dragIdsRef = React.useRef([]);

			// 清理已移出对应栏或已变为锁定的勾选 ID，避免产生无效计数。
			const prefixIdSet = new Set(prefix.map(function (item) { return item.id; }));
			const tailMovableSet = new Set(tail.filter(function (item) { return !item.lockedToTail; }).map(function (item) { return item.id; }));
			const activePrefixSelected = [];
			selectedPrefix.forEach(function (id) { if (prefixIdSet.has(id)) activePrefixSelected.push(id); });
			const activeTailSelected = [];
			selectedTail.forEach(function (id) { if (tailMovableSet.has(id)) activeTailSelected.push(id); });

			const needle = String(query || "").trim().toLocaleLowerCase();
			const matchItem = function (item) {
				if (!needle) return true;
				return (item.title + "\n" + item.content).toLocaleLowerCase().includes(needle);
			};
			const visiblePrefix = prefix.filter(matchItem);
			const visibleTail = tail.filter(matchItem);
			const visibleTailMovable = visibleTail.filter(function (item) { return !item.lockedToTail; });

			const totalCount = prefix.length + tail.length;
			const enabledCount = prefix.concat(tail).filter(function (item) { return item.enabled; }).length;
			const disabledCount = totalCount - enabledCount;

			function sumTokens(list) {
				return list.reduce(function (sum, item) { return sum + (item.enabled ? item.tokens : 0); }, 0);
			}
			function countDisabled(list) {
				return list.reduce(function (sum, item) { return sum + (item.enabled ? 0 : 1); }, 0);
			}

			function toggleOne(zone, id) {
				if (zone === "prefix") {
					setSelectedPrefix(function (prev) {
						const next = new Set(prev);
						if (next.has(id)) next.delete(id); else next.add(id);
						return next;
					});
				} else {
					setSelectedTail(function (prev) {
						const next = new Set(prev);
						if (next.has(id)) next.delete(id); else next.add(id);
						return next;
					});
				}
			}

			function toggleAll(zone) {
				const list = zone === "prefix" ? visiblePrefix : visibleTailMovable;
				if (!list.length) return;
				const currentSet = zone === "prefix" ? selectedPrefix : selectedTail;
				const allChecked = list.every(function (item) { return currentSet.has(item.id); });
				const setter = zone === "prefix" ? setSelectedPrefix : setSelectedTail;
				setter(function (prev) {
					const next = new Set(prev);
					list.forEach(function (item) {
						if (allChecked) next.delete(item.id);
						else next.add(item.id);
					});
					return next;
				});
			}

			async function executeMove(movedIds, targetZone, targetIndex, successLabel) {
				if (!movedIds || !movedIds.length || props.pending > 0 || props.deleting) return;
				const plan = planWorldBookBatchLayoutMove({
					prefix: prefix,
					tail: tail,
					movedIds: movedIds,
					targetZone: targetZone,
					targetIndex: targetIndex
				});
				if (!plan.ok) {
					if (plan.reason === "dynamic-locked") setNotice(WORLD_BOOK_CHANNEL_LOCKED_HINT);
					return;
				}
				if (!plan.changed) return;
				setNotice("");
				if (!await props.onApplyOperations(plan.operations)) return;
				const skippedText = plan.skippedLockedIds && plan.skippedLockedIds.length
					? (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookBatch.skippedLocked", { p0: plan.skippedLockedIds.length }) : ("（已跳过 " + plan.skippedLockedIds.length + " 条锁定尾部的动态条目）"))
					: "";
				setNotice(successLabel(plan) + skippedText);
				setUndoStack(function (prev) { return prev.concat([plan.undoEntries]).slice(-30); });
				// 跨栏移动后清空对应已移动项的勾选，防止连点误移。
				if (plan.channelChangedCount > 0) {
					const movedSet = new Set(movedIds);
					if (targetZone === "tail") {
						setSelectedPrefix(function (prev) {
							const next = new Set(prev);
							movedSet.forEach(function (id) { next.delete(id); });
							return next;
						});
					} else {
						setSelectedTail(function (prev) {
							const next = new Set(prev);
							movedSet.forEach(function (id) { next.delete(id); });
							return next;
						});
					}
				}
			}

			function moveSelected(fromZone) {
				const ids = fromZone === "prefix" ? activePrefixSelected : activeTailSelected;
				const targetZone = fromZone === "prefix" ? "tail" : "prefix";
				if (!ids.length) return;
				executeMove(ids, targetZone, null, function (plan) {
					return targetZone === "tail"
						? (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookBatch.movedToTail", { p0: plan.movedCount }) : ("已将 " + plan.movedCount + " 条移至注入尾部并自动保存"))
						: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookBatch.movedToPrefix", { p0: plan.movedCount }) : ("已将 " + plan.movedCount + " 条移至注入头部并自动保存"));
				});
			}

			function nudgeItem(zone, id, delta) {
				const list = zone === "prefix" ? prefix : tail;
				const at = list.findIndex(function (item) { return item.id === id; });
				if (at < 0) return;
				const target = at + delta;
				if (target < 0 || target >= list.length) return;
				// 向后移时插入点需跨越目标项，因此 +1。
				const targetIndex = delta > 0 ? target + 1 : target;
				executeMove([id], zone, targetIndex, function () {
					return zone === "prefix"
						? (globalThis.__dshTavernT?.("worldbookLayout.da98fbf0") ?? "已调整注入头部顺序（下一轮触发一次缓存重建）")
						: (globalThis.__dshTavernT?.("worldbookLayout.c561a806") ?? "已调整注入尾部顺序（不影响前缀缓存）");
				});
			}

			async function handleUndo() {
				if (!undoStack.length || props.pending > 0 || props.deleting) return;
				const last = undoStack[undoStack.length - 1];
				const ops = last.map(function (item) { return { op: "update", ref: item.ref, patch: item.patch }; });
				setNotice("");
				if (!await props.onApplyOperations(ops)) return;
				setUndoStack(function (prev) { return prev.slice(0, -1); });
				setNotice(globalThis.__dshTavernT?.("worldbookBatch.undone") ?? "已撤销上一步调整");
			}

			function clearDrag() {
				dragIdsRef.current = [];
				setDragState(null);
				setDropTarget(null);
			}

			function onItemDragStart(event, zone, item) {
				const selectedSet = zone === "prefix" ? selectedPrefix : selectedTail;
				const batch = selectedSet.has(item.id)
					? (zone === "prefix" ? activePrefixSelected : activeTailSelected)
					: [item.id];
				const ids = batch.length ? batch : [item.id];
				dragIdsRef.current = ids;
				const allMap = new Map(prefix.concat(tail).map(function (entry) { return [entry.id, entry]; }));
				const allLocked = ids.every(function (id) { return allMap.get(id)?.lockedToTail === true; });
				setDragState({ fromZone: zone, ids: ids, count: ids.length, allLocked: allLocked });
				if (event.dataTransfer) {
					event.dataTransfer.effectAllowed = "move";
					try { event.dataTransfer.setData("text/plain", ids.join(",")); } catch (_) {}
				}
			}

			function onZoneDragOver(event, zone) {
				if (!dragState) return;
				event.preventDefault();
				const blocked = zone === "prefix" && dragState.allLocked;
				if (event.dataTransfer) event.dataTransfer.dropEffect = blocked ? "none" : "move";
				if (!dropTarget || dropTarget.zone !== zone || dropTarget.itemId !== null || dropTarget.blocked !== blocked) {
					setDropTarget({ zone: zone, itemId: null, pos: "end", blocked: blocked });
				}
			}

			function onItemDragOver(event, zone, item) {
				if (!dragState) return;
				event.preventDefault();
				event.stopPropagation();
				const blocked = zone === "prefix" && dragState.allLocked;
				if (event.dataTransfer) event.dataTransfer.dropEffect = blocked ? "none" : "move";
				const rect = event.currentTarget.getBoundingClientRect();
				const pos = (event.clientY - rect.top) < rect.height / 2 ? "before" : "after";
				if (!dropTarget || dropTarget.zone !== zone || dropTarget.itemId !== item.id || dropTarget.pos !== pos || dropTarget.blocked !== blocked) {
					setDropTarget({ zone: zone, itemId: item.id, pos: pos, blocked: blocked });
				}
			}

			function onDrop(event, zone, anchorItem, posOverride) {
				event.preventDefault();
				event.stopPropagation();
				const ids = dragIdsRef.current.slice();
				const currentDrag = dragState;
				clearDrag();
				if (!ids.length) return;
				if (zone === "prefix" && currentDrag && currentDrag.allLocked) {
					setNotice(WORLD_BOOK_CHANNEL_LOCKED_HINT);
					return;
				}
				const destList = zone === "prefix" ? prefix : tail;
				let targetIndex = null;
				if (anchorItem) {
					const idx = destList.findIndex(function (entry) { return entry.id === anchorItem.id; });
					if (idx >= 0) targetIndex = posOverride === "after" ? idx + 1 : idx;
				}
				const crossed = currentDrag && currentDrag.fromZone !== zone;
				executeMove(ids, zone, targetIndex, function (plan) {
					if (crossed || plan.channelChangedCount > 0) {
						return zone === "tail"
							? (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookBatch.movedToTail", { p0: plan.movedCount }) : ("已将 " + plan.movedCount + " 条移至注入尾部并自动保存"))
							: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookBatch.movedToPrefix", { p0: plan.movedCount }) : ("已将 " + plan.movedCount + " 条移至注入头部并自动保存"));
					}
					return zone === "prefix"
						? (globalThis.__dshTavernT?.("worldbookLayout.da98fbf0") ?? "已调整注入头部顺序（下一轮触发一次缓存重建）")
						: (globalThis.__dshTavernT?.("worldbookLayout.c561a806") ?? "已调整注入尾部顺序（不影响前缀缓存）");
				});
			}

			function renderColumn(zone) {
				const isPrefix = zone === "prefix";
				const fullList = isPrefix ? prefix : tail;
				const visibleList = isPrefix ? visiblePrefix : visibleTail;
				const selectableList = isPrefix ? visiblePrefix : visibleTailMovable;
				const selectedSet = isPrefix ? selectedPrefix : selectedTail;
				const selectedCount = isPrefix ? activePrefixSelected.length : activeTailSelected.length;
				const allChecked = selectableList.length > 0 && selectableList.every(function (item) { return selectedSet.has(item.id); });
				const someChecked = !allChecked && selectableList.some(function (item) { return selectedSet.has(item.id); });
				const disabledNum = countDisabled(fullList);
				const enabledTokens = sumTokens(fullList);
				const zoneBlocked = dropTarget && dropTarget.zone === zone && dropTarget.blocked;
				const zoneActive = dropTarget && dropTarget.zone === zone && !dropTarget.blocked;
				const zoneLabel = isPrefix ? WORLD_BOOK_CHANNEL_LABELS.prefix : WORLD_BOOK_CHANNEL_LABELS.tail;
				const listAria = isPrefix
					? (globalThis.__dshTavernT?.("worldbookBatch.prefixListAria") ?? "注入头部常驻条目")
					: (globalThis.__dshTavernT?.("worldbookBatch.tailListAria") ?? "注入尾部常驻条目");

				return h("section", {
					className: "dsh-wbb-col",
					"data-zone": zone,
					"data-drop-zone": zoneBlocked ? "blocked" : (zoneActive ? "active" : undefined),
					onDragOver: function (event) { onZoneDragOver(event, zone); },
					onDrop: function (event) { onDrop(event, zone, null, "end"); }
				},
					h("header", { className: "dsh-wbb-col-head" },
						h("div", { className: "dsh-wbb-col-title-row" },
							h("label", { className: "dsh-wbb-check-all" },
								h("input", {
									type: "checkbox",
									checked: allChecked,
									ref: function (el) { if (el) el.indeterminate = someChecked; },
									disabled: !selectableList.length || props.pending > 0 || props.deleting,
									"aria-label": isPrefix
										? (globalThis.__dshTavernT?.("worldbookBatch.selectAllPrefix") ?? "全选注入头部")
										: (globalThis.__dshTavernT?.("worldbookBatch.selectAllTail") ?? "全选注入尾部（不含锁定条目）"),
									onChange: function () { toggleAll(zone); }
								}),
								h("span", { className: "dsh-wbb-col-title" }, zoneLabel)),
							h("span", { className: "dsh-wbb-col-meta" },
								fullList.length + " 条" + (enabledTokens > 0 ? " · " + wbFormatTokens(enabledTokens) + " token" : "") + (disabledNum > 0 ? " · " + disabledNum + " 禁用" : ""))),
						h("div", { className: "dsh-wbb-col-sub" },
							selectedCount > 0
								? h("span", { className: "dsh-wbb-selected-tip" }, "已选 " + selectedCount + " 条")
								: h("span", { className: "dsh-wbb-zone-hint" }, isPrefix
									? (globalThis.__dshTavernT?.("worldbookBatch.prefixHint") ?? "可复用前缀缓存，改动后下轮重建一次")
									: (globalThis.__dshTavernT?.("worldbookBatch.tailHint") ?? "每轮贴近最新消息，计入 Token 预算")),
							h("button", {
								type: "button",
								className: "dsh-wbb-inline-move",
								disabled: !selectedCount || props.pending > 0 || props.deleting,
								onClick: function () { moveSelected(zone); }
							}, isPrefix ? ("→ 移至尾部" + (selectedCount ? " (" + selectedCount + ")" : "")) : ("← 移至头部" + (selectedCount ? " (" + selectedCount + ")" : ""))))),
					visibleList.length
						? h("ul", { className: "dsh-wbb-list", "aria-label": listAria },
							visibleList.map(function (item) {
								const fullIndex = fullList.findIndex(function (entry) { return entry.id === item.id; });
								const isChecked = selectedSet.has(item.id);
								const isDragging = dragState && dragState.ids.includes(item.id);
								const dropPos = dropTarget && dropTarget.zone === zone && dropTarget.itemId === item.id && !dropTarget.blocked ? dropTarget.pos : undefined;
								const canMoveZone = !item.lockedToTail || !isPrefix;
								const titleAttr = item.lockedToTail ? WORLD_BOOK_CHANNEL_LOCKED_HINT : item.title;
								return h("li", {
									key: item.id,
									className: "dsh-wbb-row",
									"data-checked": isChecked || undefined,
									"data-disabled": !item.enabled || undefined,
									"data-locked": item.lockedToTail || undefined,
									"data-dragging": isDragging || undefined,
									"data-drop": dropPos,
									draggable: !(props.pending > 0 || props.deleting),
									onDragStart: function (event) { onItemDragStart(event, zone, item); },
									onDragEnd: clearDrag,
									onDragOver: function (event) { onItemDragOver(event, zone, item); },
									onDrop: function (event) { onDrop(event, zone, item, dropPos || "before"); }
								},
									h("input", {
										type: "checkbox",
										className: "dsh-wbb-check",
										checked: !item.lockedToTail && isChecked,
										disabled: (isPrefix ? false : item.lockedToTail) || props.pending > 0 || props.deleting,
										title: item.lockedToTail ? WORLD_BOOK_CHANNEL_LOCKED_HINT : undefined,
										"aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookBatch.selectItem", { p0: item.title }) : ("选择「" + item.title + "」")),
										onChange: function () { if (canMoveZone) toggleOne(zone, item.id); }
									}),
									h("span", { className: "dsh-wbb-grip", "aria-hidden": true, title: "拖拽调序或移至另一栏" }, "⠿"),
									h("div", { className: "dsh-wbb-main", title: titleAttr },
										h("span", { className: "dsh-wbb-name" }, item.title),
										!item.enabled ? h("span", { className: "dsh-wbb-badge is-off" }, "禁用") : null,
										item.lockedToTail ? h("span", { className: "dsh-wbb-badge is-lock", title: WORLD_BOOK_CHANNEL_LOCKED_HINT }, "锁尾部") : null,
										!item.lockedToTail && item.channelInherited ? h("span", { className: "dsh-wbb-badge is-inherit" }, "跟随全局") : null),
									h("span", { className: "dsh-wbb-meta" }, "#" + item.order + " · " + wbFormatTokens(item.tokens)),
									h("div", { className: "dsh-wbb-nudges" },
										h("button", {
											type: "button", className: "dsh-wbb-nudge",
											disabled: fullIndex <= 0 || props.pending > 0 || props.deleting,
											"aria-label": "上移「" + item.title + "」",
											title: "上移",
											onClick: function () { nudgeItem(zone, item.id, -1); }
										}, "↑"),
										h("button", {
											type: "button", className: "dsh-wbb-nudge",
											disabled: fullIndex >= fullList.length - 1 || props.pending > 0 || props.deleting,
											"aria-label": "下移「" + item.title + "」",
											title: "下移",
											onClick: function () { nudgeItem(zone, item.id, 1); }
										}, "↓")));
							}))
						: h("div", { className: "dsh-wbb-empty" },
							needle ? "没有匹配的常驻条目"
								: isPrefix ? "将右侧条目勾选后移入，或直接拖到这里"
									: "将左侧条目勾选后移入，或直接拖到这里"));
			}

			const foot = h("footer", { className: "dsh-wbb-foot" },
				h("span", { className: "dsh-wbb-foot-note" },
					globalThis.__dshTavernT?.("worldbookBatch.footNote") ?? "改动立即自动保存，可撤销；跨栏移动将显式写入「注入头部」或「注入尾部」。"),
				h(ui.Button, { primary: true, onClick: props.onClose }, globalThis.__dshTavernT?.("common.33246f6a") ?? "完成"));

			return h(ui.Modal, {
				title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookBatch.title", { p0: bookName }) : ("批量调整常驻条目 · " + bookName)),
				onClose: props.onClose,
				className: "dsh-wbb-modal",
				foot: foot
			},
				h("div", { className: "dsh-wbb-toolbar" },
					h(ui.PackSearchBox, {
						label: globalThis.__dshTavernT?.("worldbookBatch.searchLabel") ?? "筛选常驻条目",
						placeholder: globalThis.__dshTavernT?.("worldbookBatch.searchPlaceholder") ?? "搜索标题或正文…",
						value: query,
						onChange: setQuery
					}),
					h("span", { className: "dsh-wbb-summary" },
						"共 " + totalCount + " 条常驻 · 启用 " + enabledCount + (disabledCount > 0 ? " / 禁用 " + disabledCount : "")),
					h("button", {
						type: "button",
						className: "dsh-wbb-undo",
						disabled: !undoStack.length || props.pending > 0 || props.deleting,
						onClick: handleUndo
					}, "撤销" + (undoStack.length ? " (" + undoStack.length + ")" : "")),
					props.pending > 0
						? h("span", { className: "dsh-wbb-status", role: "status" }, "正在保存…")
						: (notice ? h("span", { className: "dsh-wbb-status is-ok", role: "status" }, notice) : null)),
				props.saveNotes,
				totalCount === 0
					? h("div", { className: "dsh-wbb-zero" }, "这本书里还没有常驻条目。将条目状态切换为「常驻」后即可在这里批量调整注入位置与顺序。")
					: h("div", { className: "dsh-wbb-board" },
						renderColumn("prefix"),
						h("div", { className: "dsh-wbb-shuttle", "aria-label": "批量移动" },
							h("button", {
								type: "button",
								className: "dsh-wbb-shuttle-btn",
								disabled: !activePrefixSelected.length || props.pending > 0 || props.deleting,
								title: "将左侧勾选条目移至注入尾部",
								"aria-label": "将左侧勾选条目移至注入尾部",
								onClick: function () { moveSelected("prefix"); }
							}, "→" + (activePrefixSelected.length ? " " + activePrefixSelected.length : "")),
							h("button", {
								type: "button",
								className: "dsh-wbb-shuttle-btn",
								disabled: !activeTailSelected.length || props.pending > 0 || props.deleting,
								title: "将右侧勾选条目移至注入头部",
								"aria-label": "将右侧勾选条目移至注入头部",
								onClick: function () { moveSelected("tail"); }
							}, "←" + (activeTailSelected.length ? " " + activeTailSelected.length : ""))),
						renderColumn("tail")));
		}
		function worldBookEntryTitle(entry) { return entry.comment || entry.title || (globalThis.__dshTavernT?.("common.7ff24384") ?? "未命名条目"); }
		function worldBookEntryGateState(entry) {
			if (!entry || entry.gateControlled !== true) return "";
			if (entry.gateEffectiveEnabled === true) return "on";
			return entry.enabled === false ? "standby" : "off";
		}
		function worldBookEntryGateLabel(gateState) {
			if (gateState === "on") return (globalThis.__dshTavernT?.("worldbookDetail.gateOn") ?? "程序开启");
			if (gateState === "off") return (globalThis.__dshTavernT?.("worldbookDetail.gateOff") ?? "程序关闭");
			if (gateState === "standby") return (globalThis.__dshTavernT?.("worldbookDetail.gateStandby") ?? "程序待命");
			return "";
		}
		function worldBookEntryGateNotice(gateState) {
			if (gateState === "on") return (globalThis.__dshTavernT?.("worldbookDetail.gateNoticeOn") ?? "当前局由程序门控动态控制：当前生效为开启（下方状态开关为静态默认值）");
			if (gateState === "off" || gateState === "standby") return (globalThis.__dshTavernT?.("worldbookDetail.gateNoticeOff") ?? "当前局由程序门控动态控制：当前生效为关闭（下方状态开关为静态默认值）");
			return "";
		}
		// The quiet text after an entry's name: its trigger words, else the start of its text.
		function worldBookEntryHint(entry, title) {
			const keys = entry.constant === true || isMvuUpdateEntry(entry) || isMvuCodeEntry(entry) ? [] : entry.primaryKeys || [];
			const keywords = keys.join("、");
			return keywords && keywords !== title ? keywords : String(entry.content || "").replace(/\s+/g, " ").trim().slice(0, 80);
		}
		function worldBookViewClone(view) { return JSON.parse(JSON.stringify(view || { displayName: "", description: "", entries: [], diagnostics: [] })); }
		// One entry in a group: its lamp (a menu: 常驻 / 非常驻 / 禁用), the name and the quiet hint; a click opens it. `children` is
		// the entry's fields when it opens in place.
		// `reorder`: the row's useListReorder props when its group can be reordered; `menuItems(close)`: its right click / long
		// press menu (the same items as ⋯). Presses and keys inside the opened fields are the fields' own.
		function WorldBookEntryRow(props) {
			const h = React.createElement, entry = props.entry, title = worldBookEntryTitle(entry), hint = worldBookEntryHint(entry, title);
			const gateState = worldBookEntryGateState(entry), gateLabel = worldBookEntryGateLabel(gateState);
			const effectiveOff = gateState ? gateState !== "on" : entry.enabled === false;
			const reorder = props.reorder || {}, reorderable = !!reorder["data-reorder-id"];
			const rowMenu = packUi.useContextMenu({ label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.c95d29dd", { p0: title }) : ("「" + title + "」操作")), content: props.menuItems || null, hold: !reorderable });
			const own = function (name) {
				const handlers = [reorder[name], rowMenu.target[name]].filter(Boolean);
				return handlers.length ? function (event) {
					if (event.target && event.target.closest && event.target.closest(".dsh-wbd-editor")) return;
					handlers.forEach(function (handler) { handler(event); });
				} : undefined;
			};
			const rowProps = Object.assign({}, reorder, rowMenu.target, { onPointerDown: own("onPointerDown"), onKeyDown: own("onKeyDown"), onContextMenu: own("onContextMenu") });
			return h("li", Object.assign(rowProps, { className: "dsh-wbd-entry", role: "option", tabIndex: -1, "aria-selected": !!props.selected, "data-open": props.children ? true : undefined, "data-off": effectiveOff || undefined, "data-gate": gateState || undefined }),
				h("div", { className: "dsh-wbd-entry-row", onClick: props.onOpen },
					reorderable ? h("span", { className: "dsh-wbd-entry-grip", "aria-hidden": true, title: (globalThis.__dshTavernT?.("common.2980f293") ?? "拖动排序") },
						h("svg", { width: 10, height: 16, viewBox: "0 0 10 16", fill: "currentColor" }, [4, 8, 12].map(function (y) { return h(React.Fragment, { key: y }, h("circle", { cx: 3, cy: y, r: 1.2 }), h("circle", { cx: 7, cy: y, r: 1.2 })); }))) : null,
					h(packUi.LampMenu, { mode: worldBookEntryLamp(entry), onOff: isMvuUpdateEntry(entry) || isMvuCodeEntry(entry), words: WORLD_BOOK_LAMP_WORDS, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.c701008c", { p0: title }) : ("「" + title + "」的状态")),
						anchorClassName: "ap-item-lamp-anchor", className: "ap-item-lamp", onChange: props.onLamp }),
					h("button", { type: "button", className: "dsh-wbd-entry-main", "aria-expanded": !!props.selected, title: title,
						onClick: function (event) { event.stopPropagation(); props.onOpen(); } },
						h("span", { className: "dsh-wbd-entry-name" }, title),
						gateLabel ? h("span", { className: "dsh-wbd-gate-badge", "data-gate": gateState }, gateLabel) : null,
						hint && hint !== title ? h("span", { className: "dsh-wbd-entry-hint" }, hint) : null),
					props.menu || null),
				props.children || null,
				rowMenu.layer || null);
		}
		// 内容: the text reads as prose under its label (like the card page's opened texts); ✎ or a double click turns it into the
		// field, which saves when it is left.
		function WorldBookEntryText(props) {
			const h = React.createElement, [editing, setEditing] = React.useState(false), readOnly = props.readOnly === true;
			const Modern = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.WorldbookWorkbench?.WorldBookEntryTextUi;
			if (Modern) return h(Modern, Object.assign({}, props, { InlineField, editing, setEditing }));
			return h("div", { className: "dsh-wbd-text", "data-readonly": readOnly || undefined, onBlur: function (event) { if (editing && !event.currentTarget.contains(event.relatedTarget)) setTimeout(function () { setEditing(false); }, 0); } },
				h("div", { className: "dsh-wbd-text-head" }, h("span", null, readOnly ? "程序管理 · 只读，不进入 LLM" : (globalThis.__dshTavernT?.("common.163aec91") ?? "内容")),
					readOnly || editing ? null : h("button", { type: "button", className: "ap-icon-button dsh-card-fold-edit", "aria-label": (globalThis.__dshTavernT?.("worldbookDetail.b527a049") ?? "编辑内容"), title: (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑"), onClick: function () { setEditing(true); } }, h(packUi.Glyph, { name: "edit" }))),
				!readOnly && editing
					? h(InlineField, { kind: "text", multiline: true, lines: true, wide: true, hideLabel: true, trim: false, label: (globalThis.__dshTavernT?.("common.163aec91") ?? "内容"), value: props.value, autoEdit: true, onCommit: props.onCommit })
					: h("div", { className: "dsh-wbd-text-body", "data-empty": (globalThis.__dshTavernT?.("worldbookDetail.b4473300") ?? "还没有内容"), onDoubleClick: readOnly ? undefined : function () { setEditing(true); } }, props.value));
		}
		// An entry's fields: 标题 · 状态 · 注入位置 (constant entries only) · 触发词 · 内容. Legacy trigger-rule and SillyTavern-compat fields remain in
		// the underlying data and runtime activation logic, but are hidden from the entry editor UI. Each field saves when left.
		function WorldBookEntryEditor(props) {
			const h = React.createElement, entry = props.entry, codeOnly = isMvuCodeEntry(entry), background = isMvuUpdateEntry(entry) || codeOnly;
			const set = function (patch) { return props.onPatch(patch); };
			const help = function (label, text) { return h(HelpTip, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label + " 说明")) }, text); };
			const isConstant = !background && entry.constant === true;
			const words = !background && entry.constant !== true;
			const bookChannel = worldBookChannelValue(props.bookChannel);
			const entryChannel = worldBookChannelValue(entry.channel);
			const channelInherited = entry.channelInherited !== false;
			const lockedToTail = isConstant && isWorldBookEntryLockedToTail(entry);
			const channelLabel = globalThis.__dshTavernT?.("worldbookDetail.7649917f") ?? "注入位置";
			const gateState = worldBookEntryGateState(entry), gateLabel = worldBookEntryGateLabel(gateState), gateNotice = worldBookEntryGateNotice(gateState);
			const ModernEditor = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.WorldbookWorkbench?.WorldBookEntryEditorUi;
			return h(ModernEditor || "div", ModernEditor ? { gateState, gateLabel, gateNotice } : { className: "dsh-wbd-editor" },
				!ModernEditor && gateState ? h("div", { className: "dsh-wbd-gate-notice", "data-gate": gateState, role: "note" },
					h("span", { className: "dsh-wbd-gate-badge", "data-gate": gateState }, gateLabel),
					h("span", { className: "dsh-wbd-gate-notice-text" }, gateNotice)) : null,
				h(InlineGrid, { label: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目"), columns: 1, className: "dsh-wbd-fields" },
					h(InlineField, { key: "comment", kind: "text", label: (globalThis.__dshTavernT?.("common.748d7dc7") ?? "标题"), value: entry.comment || "", onCommit: function (value) { return set({ comment: value, title: value }); } }),
					h(InlineRow, { key: "lamp", label: (globalThis.__dshTavernT?.("common.62e951a6") ?? "状态") }, h(packUi.LampMenu, { named: true, mode: worldBookEntryLamp(entry), onOff: background, words: WORLD_BOOK_LAMP_WORDS, label: (globalThis.__dshTavernT?.("common.62e951a6") ?? "状态"), onChange: props.onLamp })),
					isConstant ? (lockedToTail
						? h(InlineField, {
							key: "channel", kind: "menu", label: channelLabel, disabled: true,
							value: "tail",
							options: [{ value: "tail", label: WORLD_BOOK_CHANNEL_LABELS.tail }],
							title: WORLD_BOOK_CHANNEL_LOCKED_HINT,
							help: help(channelLabel, WORLD_BOOK_CHANNEL_LOCKED_HINT),
							trail: h("span", { className: "dsh-wbd-channel-lock-note" }, WORLD_BOOK_CHANNEL_LOCKED_HINT),
							onCommit: function () {}
						})
						: h(InlineField, {
							key: "channel", kind: "menu", label: channelLabel,
							value: channelInherited ? WORLD_BOOK_CHANNEL_INHERIT : entryChannel,
							options: [{ value: WORLD_BOOK_CHANNEL_INHERIT, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.dc311cb4", { p0: WORLD_BOOK_CHANNEL_LABELS[bookChannel] }) : ("跟随当前世界书全局设置（" + WORLD_BOOK_CHANNEL_LABELS[bookChannel] + "）")) }].concat(WORLD_BOOK_CHANNEL_OPTIONS),
							help: help(channelLabel, (channelInherited ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.75dcb8ad", { p0: WORLD_BOOK_CHANNEL_LABELS[bookChannel] }) : ("跟随当前世界书全局设置（" + WORLD_BOOK_CHANNEL_LABELS[bookChannel] + "）。")) : "") + WORLD_BOOK_CHANNEL_HINTS[channelInherited ? bookChannel : entryChannel]),
							onCommit: function (value) {
								return value === WORLD_BOOK_CHANNEL_INHERIT
									? set({ channel: null, channelInherited: true })
									: set({ channel: value, channelInherited: false });
							}
						})) : null,
					words ? h(InlineField, { key: "primaryKeys", kind: "chips", label: (globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"), value: entry.primaryKeys || [], help: help((globalThis.__dshTavernT?.("common.99acbb9f") ?? "触发词"), (globalThis.__dshTavernT?.("worldbookDetail.6314153f") ?? "在本轮输入和近期对话中匹配，默认忽略大小写。可以写 /正则/，也可在触发规则中开启整词匹配。")), onCommit: function (value) { return set({ primaryKeys: value }); } }) : null,
					words ? h(InlineField, { key: "secondaryKeys", kind: "chips", label: (globalThis.__dshTavernT?.("worldbookDetail.e58134f3") ?? "二级触发词"), hideEmpty: true, value: entry.secondaryKeys || [], onCommit: function (value) { return set({ secondaryKeys: value }); } }) : null),
				h(WorldBookEntryText, { value: entry.content || "", readOnly: codeOnly, onCommit: function (value) { return set({ content: value }); } }));
		}
		function WorldBookDetail(props) {
			const askConfirm = useTavernConfirm(props.sessionId);
			const h = React.createElement, ui = packUi, record = props.record, source = record.source;
			const [draft, setDraft] = React.useState(function () { return worldBookViewClone(record.view); });
			const draftRef = React.useRef(draft);
			draftRef.current = draft;
			const mountedRef = React.useRef(true);
			React.useEffect(function () {
				mountedRef.current = true;
				return function () { mountedRef.current = false; };
			}, []);
			const confirmedViewRef = React.useRef(draft);
			const revision = React.useRef(record.revision);
			// The parent echoes our own view after a save. Do not keep old books alive just to identify those echoes.
			const savedViewsRef = React.useRef(null);
			if (!savedViewsRef.current) savedViewsRef.current = new WeakSet();
			React.useEffect(function () {
				if (savedViewsRef.current.has(record.view)) return;
				revision.current = record.revision;
				const fresh = worldBookViewClone(record.view);
				confirmedViewRef.current = fresh;
				draftRef.current = fresh;
				setDraft(fresh);
			}, [record.view, record.revision]);
			const [pending, setPending] = React.useState(0);
			const edits = React.useRef([]), batchFailed = React.useRef(false);
			const deletingRef = React.useRef(false);
			const [deleting, setDeleting] = React.useState(false);
			const [saved, setSaved] = React.useState(false);
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("worldbookDetail.cbe956cc") ?? "世界书编辑"));
			const [query, setQuery] = React.useState(""), deferredQuery = React.useDeferredValue(query);
			const [filter, setFilter] = React.useState("all");
			const [entrySort, setEntrySort] = React.useState(function () {
				try { return normalizeWorldBookEntrySort(window.localStorage.getItem(WORLD_BOOK_ENTRY_SORT_STORAGE_KEY)); }
				catch (_) { return "book"; }
			});
			const [entrySortReversed, setEntrySortReversedState] = React.useState(function () {
				try { return window.localStorage.getItem(WORLD_BOOK_ENTRY_SORT_REVERSE_STORAGE_KEY) === "1"; }
				catch (_) { return false; }
			});
			function setEntrySortReversed(value) {
				setEntrySortReversedState(value);
				try { window.localStorage.setItem(WORLD_BOOK_ENTRY_SORT_REVERSE_STORAGE_KEY, value ? "1" : "0"); } catch (_) {}
			}
			// Another sort starts 正序 (as 人物卡库).
			function changeEntrySort(value) {
				const next = normalizeWorldBookEntrySort(value);
				setEntrySort(next);
				setEntrySortReversed(false);
				try { window.localStorage.setItem(WORLD_BOOK_ENTRY_SORT_STORAGE_KEY, next); } catch (_) {}
			}
			const [openRefs, setOpenRefs] = React.useState(function () { return props.initialOpenRef ? new Set([props.initialOpenRef]) : new Set(); });
			React.useEffect(function () {
				if (!props.initialOpenRef) return;
				setOpenRefs(function (current) { return current.has(props.initialOpenRef) ? current : new Set(current).add(props.initialOpenRef); });
			}, [props.initialOpenRef]);
			const [renaming, setRenaming] = React.useState(false);
			const [batchOpen, setBatchOpen] = React.useState(false);
			// Writes run one after another. `applyView` (an entry or the name / 说明) is a lean write: the server answers with the
			// revision and the page keeps its own copy; without it (add, delete) the whole book comes back.
			const conflict = useRevisionDraft(async function () {
				const fresh = await rpc("getWorldBook", { source }, props.sessionId);
				props.onSaved(fresh, source);
				setSaved(false);
			}, function ({ update, targets }) {
				// Embedded refs are array offsets. Never replay an old offset onto a different entry.
				if (targets.some(({ ref, uid }) => !confirmedViewRef.current.entries.some(entry => entry.ref === ref && entry.sourceUid === uid))) {
					throw new Error("原条目已移动或删除，请从未保存的改动中复制内容。");
				}
				return persist(update, null);
			}, setError);
			function persist(update, applyView, baseline) {
				if (applyView) {
					draftRef.current = applyView(draftRef.current);
					setDraft(draftRef.current);
				}
				if (!edits.current.length) { batchFailed.current = false; setError(""); }
				edits.current.push(applyView);
				setPending(edits.current.length);
				setSaved(false);
				if (props.onDirty) props.onDirty(true, source);
				return props.enqueueWrite(async function () {
					let result;
					try {
						result = await rpc("updateWorldBook", { source: source, expectedRevision: baseline ? baseline.revision : revision.current, lean: !!applyView, update: update }, props.sessionId);
						revision.current = result.revision;
					} catch (err) {
						batchFailed.current = true;
						// The error itself, not its text: its code and field path say what was rejected.
						if (mountedRef.current && err.code === "REVISION_CONFLICT" && !baseline) {
							const entries = new Map(confirmedViewRef.current.entries.map(entry => [entry.ref, entry]));
							const targets = (update.operations || []).filter(op => op.ref).map(({ ref }) => ({ ref, uid: entries.get(ref)?.sourceUid }));
							const labels = { comment: "标题", content: "内容", enabled: "启用", constant: "常驻", primaryKeys: "触发词", secondaryKeys: "二级触发词", channel: "注入位置", description: "说明", name: "书名", order: "排序", position: "插入点", depth: "深度", role: "角色" };
							const preview = (update.operations || [{ patch: update }]).map(function (op) {
								if (op.op === "add") return "新增条目";
								const title = entries.get(op.ref)?.title || "";
								if (op.op === "delete") return "删除条目：" + title;
								const fields = Object.entries(op.patch).map(([key, value]) => (labels[key] || key) + "：" + (key === "channel" ? WORLD_BOOK_CHANNEL_LABELS[value] || "跟随当前世界书全局设置" : typeof value === "boolean" ? (value ? "是" : "否") : String(value) || "（清空）"));
								return [title, ...fields].filter(Boolean).join("\n");
							}).join("\n\n");
							conflict.reject({ update, targets, preview });
						} else if (mountedRef.current) setError(err);
					}
					edits.current.shift();
					if (result) {
						const committed = applyView ? applyView(confirmedViewRef.current) : result.view;
						confirmedViewRef.current = committed;
						savedViewsRef.current.add(committed);
						if (mountedRef.current) {
							props.onSaved(applyView ? function (current) {
								if (!current || !worldBookSameSource(current.source, source)) return current;
								return Object.assign({}, current, { view: committed, revision: result.revision ?? current.revision });
							} : result, source);
						}
					}
					if (mountedRef.current) {
						// Rebase edits made while an add was in flight, or remove a rejected patch from the draft.
						if (!applyView || !result) {
							let next = confirmedViewRef.current;
							for (const edit of edits.current) if (edit) next = edit(next);
							draftRef.current = next;
							setDraft(next);
						}
						setPending(edits.current.length);
						if (!edits.current.length) {
							setSaved(!batchFailed.current);
							if (props.onDirty) props.onDirty(false, source);
						}
					}
					if (result) notifyTavernDataChanged(["worldbooks", "cards"], mountedRef.current ? "worldbooks" : "");
					return result;
				});
			}
			function applyEntryPatch(base, ref, patch) {
				const bookChannel = worldBookChannelValue(base.channel);
				const localPatch = Object.assign({}, patch);
				if (Object.prototype.hasOwnProperty.call(patch, "channel")) {
					if (patch.channel === null || patch.channel === "") {
						localPatch.channel = bookChannel;
						localPatch.channelInherited = true;
					} else {
						localPatch.channel = worldBookChannelValue(patch.channel);
						localPatch.channelInherited = false;
					}
				}
				return Object.assign({}, base, { entries: (base.entries || []).map(function (entry) { return entry.ref === ref ? Object.assign({}, entry, localPatch) : entry; }) });
			}
			function patchEntry(ref, patch) {
				if (deletingRef.current || !mountedRef.current) return;
				const sent = Object.assign({}, patch);
				delete sent.title;
				delete sent.channelInherited;
				return persist({ operations: [{ op: "update", ref: ref, patch: sent }] }, function (base) { return applyEntryPatch(base, ref, patch); });
			}
			// 仅更新整本全局注入位置：设为「跟随当前世界书全局设置」的常驻条目自动跟随变化，单独覆盖过的条目保留自身设置。
			function applyBookChannel(value) {
				const nextChannel = worldBookChannelValue(value);
				return persist({ channel: nextChannel }, function (base) {
					return Object.assign({}, base, {
						channel: nextChannel,
						entries: (base.entries || []).map(function (entry) {
							return entry.channelInherited !== false ? Object.assign({}, entry, { channel: nextChannel, channelInherited: true }) : entry;
						})
					});
				});
			}
			function saveMeta(key, value) {
				const current = draftRef.current, field = key === "name" ? "displayName" : key;
				if ((current[field] || "") === value) return;
				return persist({ [key]: value }, function (base) { return Object.assign({}, base, { [field]: value }); });
			}
			function openEntry(ref) {
				setOpenRefs(function (current) { const next = new Set(current); if (next.has(ref)) next.delete(ref); else next.add(ref); return next; });
			}
			async function addEntry() {
				if (deletingRef.current || edits.current.length) return;
				const before = new Set(draftRef.current.entries.map(function (entry) { return entry.ref; }));
				const result = await persist({ operations: [{ op: "add", entry: {
					comment: (globalThis.__dshTavernT?.("worldbookDetail.03c91822") ?? "新条目"), content: "", enabled: true, primaryKeys: [], secondaryKeys: [], constant: false, selective: false, selectiveLogic: 0, order: 100,
					position: draftRef.current.format === "sillytavern-worldbook" ? 0 : "after_char", depth: 4, role: 0,
					probabilityEnabled: true, probability: 100, caseSensitive: false, matchWholeWords: false } }] }, null);
				const created = result && result.view && (result.view.entries || []).find(function (entry) { return !before.has(entry.ref); });
				if (!created || !mountedRef.current) return;
				setQuery(""); setFilter("all");
				setOpenRefs(function (current) { return new Set(current).add(created.ref); });
			}
			async function removeEntry(entry) {
				// An embedded ref is only an identity within the revision shown in the confirmation.
				if (revision.current == null || !draftRef.current.entries.includes(entry)) return;
				const baseline = { revision: revision.current };
				if (!await askConfirm((globalThis.__dshTavernT?.("worldbookDetail.fbdb4a74") ?? "删除后不能恢复。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.d6c06345", { p0: worldBookEntryTitle(entry) }) : ("删除条目「" + worldBookEntryTitle(entry) + "」？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "worldbook-entry" })) return;
				if (!mountedRef.current || deletingRef.current) return;
				// Embedded refs are array offsets. Do not accept actions on the old rows during a splice.
				deletingRef.current = true;
				setDeleting(true);
				try {
					const before = draftRef.current;
					const result = await persist({ operations: [{ op: "delete", ref: entry.ref }] }, null, baseline);
					if (!result || !mountedRef.current) return;
					const remaining = before.entries.filter(item => item.ref !== entry.ref);
					setOpenRefs(current => {
						const next = new Set();
						remaining.forEach((item, index) => {
							const ref = before.format === "sillytavern-worldbook" ? item.ref : result.view.entries[index]?.ref;
							if (ref && current.has(item.ref)) next.add(ref);
						});
						return next;
					});
				} finally {
					deletingRef.current = false;
					if (mountedRef.current) setDeleting(false);
				}
			}
			const entries = draft.entries || [];
			const title = draft.displayName || (globalThis.__dshTavernT?.("worldbookDetail.b8fa090b") ?? "未命名世界书");
			// 注入顺序: `ref` goes in front of `beforeRef` (null = last) within its group as shown (倒序 shows it turned round).
			// One update with the planned 排序 writes.
			function moveEntry(groupKey, ref, beforeRef) {
				if (deletingRef.current || !mountedRef.current) return;
				// A drag keeps the handler from pointerdown. After a refresh either ref may be gone or point to a different row.
				if (revision.current == null || entries !== draftRef.current.entries) return;
				const baseline = { revision: revision.current };
				const group = sortWorldBookEditorGroups(groupWorldBookEditorEntries(entries, "", "all"), entries, "prompt")[groupKey].map(function (item) { return item.entry; });
				if (entrySortReversed) {
					// The new order as shown, turned back: the entry that follows `ref` there is the one it goes in front of.
					const shown = group.map(function (entry) { return entry.ref; }).reverse().filter(function (key) { return key !== ref; });
					shown.splice(beforeRef === null ? shown.length : shown.indexOf(beforeRef), 0, ref);
					shown.reverse();
					beforeRef = shown[shown.indexOf(ref) + 1] ?? null;
				}
				const find = function (key) { return group.find(function (entry) { return entry.ref === key; }) || null; };
				const moved = find(ref);
				if (!moved) return;
				const plan = planPromptOrderMove(group, moved, beforeRef === null ? null : find(beforeRef));
				if (!plan.length) return;
				const patches = new Map(plan.map(function (item) { return [item.entry.ref, item.patch]; }));
				return persist({ operations: plan.map(function (item) { return { op: "update", ref: item.entry.ref, patch: item.patch }; }) }, function (base) {
					return Object.assign({}, base, { entries: (base.entries || []).map(function (entry) { return patches.has(entry.ref) ? Object.assign({}, entry, patches.get(entry.ref)) : entry; }) });
				}, baseline);
			}
			// An entry's menu items (⋯ and its right click / long press): 上移 · 下移 while its group reorders, 删除条目…. A pick does not
			// reach the row (its click opens or closes the entry).
			const entryMenuItems = function (entry, groupKey, close) {
				const ids = (reorderIds[groupKey] || []), at = ids.indexOf(entry.ref), movable = reorderOn && ids.length > 1 && at >= 0;
				return h(React.Fragment, null,
					movable ? h(ui.MenuItem, { disabled: at <= 0, onClick: function (event) { event.stopPropagation(); close(); moveEntry(groupKey, entry.ref, ids[at - 1]); } }, (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移")) : null,
					movable ? h(ui.MenuItem, { disabled: at >= ids.length - 1, onClick: function (event) { event.stopPropagation(); close(); moveEntry(groupKey, entry.ref, ids[at + 2] ?? null); } }, (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移")) : null,
					h(ui.MenuItem, { danger: true, onClick: function () { close(); removeEntry(entry); } }, (globalThis.__dshTavernT?.("common.97470a51") ?? "删除条目")));
			};
			const entryMenu = function (entry, groupKey) {
				return h(ui.Popover, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.c95d29dd", { p0: worldBookEntryTitle(entry) }) : ("「" + worldBookEntryTitle(entry) + "」操作")), className: "dsh-wbd-entry-more",
					trigger: function (t) { return h(ui.IconButton, { icon: "more", label: (globalThis.__dshTavernT?.("worldbookDetail.acd3b86a") ?? "条目操作"), "aria-expanded": t.open, className: "ap-icon-button dsh-card-row-icon", onClick: function (event) { event.stopPropagation(); t.toggle(event); } }); },
					content: function (close) { return entryMenuItems(entry, groupKey, close); } });
			};
			const currentBookChannel = worldBookChannelValue(draft.channel);
			const editor = function (entry) {
				return h(WorldBookEntryEditor, { key: "editor:" + entry.ref, entry: entry, index: entries.indexOf(entry), format: draft.format, bookChannel: currentBookChannel,
					onPatch: function (patch) { return patchEntry(entry.ref, patch); }, onLamp: function (mode) { return patchEntry(entry.ref, worldBookLampPatch(mode)); } });
			};
			// ---- head
			const more = h(ui.Popover, { label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.b2800f5b", { p0: title }) : (title + " 操作")), className: "dsh-wbd-more",
				trigger: function (t) { return h(ui.IconButton, { icon: "more", label: (globalThis.__dshTavernT?.("common.77836d3a") ?? "更多操作"), "aria-expanded": t.open, className: "ap-icon-button dsh-card-more", onClick: t.toggle }); },
				content: function (close) {
					const run = function (fn) { return function () { close(); fn(); }; };
					return h(React.Fragment, null,
						h(ui.MenuItem, { onClick: run(props.onExport) }, (globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
						props.onRename ? h(ui.MenuItem, { disabled: props.busy, onClick: run(props.onRename) }, (globalThis.__dshTavernT?.("common.c2a64683") ?? "重命名文件…")) : null,
						props.onMention ? h(ui.MenuItem, { onClick: run(props.onMention) }, (globalThis.__dshTavernT?.("common.93c71c2e") ?? "在对话中引用")) : null,
						h("div", { className: "ap-menu-sep", role: "separator" }),
						h(ui.MenuItem, { danger: true, disabled: props.busy, onClick: run(props.onDelete) }, (globalThis.__dshTavernT?.("worldbookDetail.4b590178") ?? "删除世界书…")));
				} });
			const name = renaming
				? h("div", { className: "dsh-wbd-name-edit", onBlur: function (event) { if (!event.currentTarget.contains(event.relatedTarget)) setTimeout(function () { setRenaming(false); }, 0); } },
					h(InlineField, { kind: "text", label: (globalThis.__dshTavernT?.("worldbookDetail.37087321") ?? "世界书名称"), hideLabel: true, value: draft.displayName || "", autoEdit: true,
						onCommit: function (value) { setRenaming(false); if (value.trim()) saveMeta("name", value.trim()); } }))
				: h("h2", { className: "dsh-card-name" }, h("span", { className: "dsh-card-name-text", title: title }, title),
					h("button", { type: "button", className: "ap-icon-button dsh-card-rename", "aria-label": (globalThis.__dshTavernT?.("worldbookDetail.4d913176") ?? "改名"), title: (globalThis.__dshTavernT?.("worldbookDetail.4d913176") ?? "改名"), onClick: function () { setRenaming(true); } }, h(ui.Glyph, { name: "edit" })));
			const ModernDetailHeader = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.WorldbookWorkbench?.WorldBookDetailHeaderUi;
			const head = ModernDetailHeader ? h(ModernDetailHeader, {
				title, editing: renaming ? name : null, onRename: function () { setRenaming(true); }, onBack: props.onBack,
				backLabel: (globalThis.__dshTavernT?.("common.20f4da75") ?? "返回世界书库"),
				renameLabel: (globalThis.__dshTavernT?.("worldbookDetail.4d913176") ?? "改名"),
				saveState: pending || saved ? (pending ? (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") : (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存")) : "", more
			}) : h("header", { className: "dsh-wbd-head" },
				h("div", { className: "dsh-card-title-row" },
					h("button", { type: "button", className: "ap-icon-button dsh-card-back", "aria-label": (globalThis.__dshTavernT?.("common.20f4da75") ?? "返回世界书库"), title: (globalThis.__dshTavernT?.("common.20f4da75") ?? "返回世界书库"), onClick: props.onBack }, h(ui.Glyph, { name: "back" })),
					name,
					pending || saved ? h("span", { className: "ap-save-state dsh-wbd-save", role: "status" }, pending ? (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") : (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存")) : null,
					more));
			const saveNotes = h(React.Fragment, null, conflict.notice, error ? h(ui.HintLine, { text: error }) : null);
			const notes = h(React.Fragment, null,
				batchOpen ? null : saveNotes,
				props.stale && !conflict.notice ? h(ui.HintLine, { text: (globalThis.__dshTavernT?.("worldbookDetail.fcc8afeb") ?? "这本世界书在别处改过了"), action: (globalThis.__dshTavernT?.("common.0a12f2eb") ?? "重新载入"), onAction: props.onReload }) : null,
				props.error ? h(ui.HintLine, { text: props.error }) : null,
				(record.view.diagnostics || []).map(function (item, index) { return h(ui.HintLine, { key: "d" + index, text: item.message }); }));
			// ---- 设置 and 人物卡
			const channelGroupKeys = function (event) {
				if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
				const buttons = event.currentTarget && event.currentTarget.querySelectorAll ? Array.from(event.currentTarget.querySelectorAll("button")) : [];
				if (!buttons.length) return;
				const active = typeof document !== "undefined" ? document.activeElement : null;
				const at = Math.max(0, buttons.indexOf(active));
				const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
					: (at + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length;
				event.preventDefault();
				const chosen = WORLD_BOOK_CHANNEL_OPTIONS[next];
				if (chosen && pending === 0) applyBookChannel(chosen.value);
				if (buttons[next] && buttons[next].focus) buttons[next].focus();
			};
			function applyBatchOperations(operations) {
				if (deletingRef.current || !mountedRef.current || !operations || !operations.length) return;
				return persist({ operations: operations }, function (base) {
					return operations.reduce(function (acc, op) {
						return applyEntryPatch(acc, op.ref, op.patch);
					}, base);
				});
			}
			const kit = typeof tavernModernUi !== "undefined" && tavernModernUi?.UI;
			const constantBatchCount = entries.filter(function (entry) {
				return entry && entry.constant === true && !isMvuUpdateEntry(entry) && !isMvuCodeEntry(entry);
			}).length;
			const settings = h(ui.StageSection, { detail: true, key: "settings", title: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), foldKey: "worldbook-detail:settings" },
				source.kind === "standalone" ? h(ui.SwitchRow, { icon: "globe", label: (globalThis.__dshTavernT?.("common.3af2ad9a") ?? "全局生效"), checked: props.globalEnabled, disabled: props.busy, onChange: props.onToggleGlobal,
					help: (globalThis.__dshTavernT?.("worldbookDetail.0a79e5df") ?? "所有人物卡都使用这本书。新对话直接生效；已有对话要重新载入人物卡和世界书，这会覆盖对话里对世界书的修改。") }) : null,
				h(InlineGrid, { label: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), columns: 1, className: "dsh-wbd-fields" },
					h(InlineRow, {
						key: "channel", label: (globalThis.__dshTavernT?.("worldbookDetail.7649917f") ?? "注入位置"),
						help: h(HelpTip, { label: (globalThis.__dshTavernT?.("worldbookDetail.6dd1e0cf") ?? "整本注入位置 说明") }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.c9643c9c", { p0: WORLD_BOOK_CHANNEL_LABELS[currentBookChannel] }) : ("设置本书常驻条目的全局默认注入位置（选「跟随当前世界书全局设置」的常驻条目会自动跟随；单独覆盖过的条目保留自身设置）。当前默认：" + WORLD_BOOK_CHANNEL_LABELS[currentBookChannel] + "。非常驻条目统一在命中触发词后注入尾部。")))
					}, kit ? h(kit.Inline, { gap: 8, wrap: true },
						h(kit.Segmented, { size: "sm", "aria-label": (globalThis.__dshTavernT?.("worldbookDetail.9a662570") ?? "整本注入位置"),
						 options: WORLD_BOOK_CHANNEL_OPTIONS, value: currentBookChannel, disabled: pending > 0, onValueChange: applyBookChannel }),
						h(kit.Button, { size: "sm", variant: "outline", className: "dsh-wbd-batch-btn", disabled: deleting, onClick: () => setBatchOpen(true) },
						 (globalThis.__dshTavernT?.("worldbookDetail.batchLayoutBtn") ?? "批量调整"),
						 constantBatchCount > 0 ? h(kit.Badge, null, constantBatchCount) : null))
					: h("div", { className: "dsh-wbd-channel-row" },
						h("div", { className: "ap-segmented dsh-wbd-channel-seg", role: "group", "aria-label": (globalThis.__dshTavernT?.("worldbookDetail.9a662570") ?? "整本注入位置"), onKeyDown: channelGroupKeys },
							WORLD_BOOK_CHANNEL_OPTIONS.map(function (option) {
								return h("button", {
									key: option.value, type: "button", className: "dsh-wbd-channel-opt",
									"aria-pressed": currentBookChannel === option.value,
									disabled: pending > 0 || undefined,
									onClick: function () { applyBookChannel(option.value); }
								}, option.label);
							})),
						h("button", {
							type: "button",
							className: "dsh-wbd-batch-btn",
							disabled: deleting || undefined,
							onClick: function () { setBatchOpen(true); }
						},
							h(ui.Glyph, { name: "layers" }),
							h("span", null, (globalThis.__dshTavernT?.("worldbookDetail.batchLayoutBtn") ?? "批量调整")),
							constantBatchCount > 0 ? h("span", { className: "dsh-wbd-batch-count" }, constantBatchCount) : null))),
					h(InlineField, { key: "description", kind: "text", multiline: true, lines: true, wide: true, hideEmpty: true, label: (globalThis.__dshTavernT?.("common.26670dda") ?? "说明"), value: draft.description || "",
						onCommit: function (value) { return saveMeta("description", value); } })));
			const relations = props.associations;
			const bound = relations ? relations.boundCards || [] : null;
			const unbound = relations ? (relations.cards || []).filter(function (card) { return !card.bound; }) : [];
			const cards = h(ui.StageSection, { detail: true, key: "cards", title: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), meta: bound ? bound.length : undefined, foldKey: "worldbook-detail:cards",
				help: (globalThis.__dshTavernT?.("worldbookDetail.21c7e76d") ?? "绑定了这本书的人物卡。一张卡绑多本书时，书里设定互相矛盾，AI 可能会混淆。") },
				!bound ? h(PanelLoading, { shape: "rows", count: 1, label: (globalThis.__dshTavernT?.("common.c1719848") ?? "正在读取人物卡…") }) : h(React.Fragment, null,
					bound.length ? h("ul", { className: "dsh-wbd-cards", "aria-label": (globalThis.__dshTavernT?.("common.6ca11c45") ?? "已绑定的人物卡") }, bound.map(function (card) {
						const label = card.name || card.path;
						return h("li", { key: card.path, className: "dsh-wbd-card" },
							h("button", { type: "button", className: "dsh-wbd-card-link", title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0062c8b2", { p0: label }) : ("在人物卡库打开「" + label + "」")), onClick: function () { props.onOpenCard(card.path); } },
								h(ui.Glyph, { name: "card" }), h("span", { className: "dsh-wbd-card-name" }, label), h(ui.Glyph, { name: "openExternal" })),
							h("button", { type: "button", className: "ap-icon-button dsh-card-row-icon", disabled: props.bindingBusy, title: (globalThis.__dshTavernT?.("common.80d59b59") ?? "解绑"), "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.385fe7f4", { p0: label }) : ("解绑「" + label + "」")),
								onClick: function () { props.onUnbindCard(card.path); } }, h(ui.Glyph, { name: "close" })));
					})) : null,
					h(WorldBookAddMenu, { label: (globalThis.__dshTavernT?.("common.79cd85fb") ?? "绑定人物卡"), noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), choices: unbound.map(function (card) { return { value: card.path, name: card.name || card.path, note: "" }; }),
						loading: false, disabled: props.bindingBusy, onOpen: function () {}, onPick: props.onBindCard })));
			// ---- 条目
			const groups = sortWorldBookEditorGroups(groupWorldBookEditorEntries(entries, deferredQuery, filter), entries, entrySort, entrySortReversed);
			const narrowing = !!deferredQuery.trim() || filter !== "all";
			// A search leaves gaps in a group, so only the whole group (the lamp filter shows whole groups) reorders.
			const reorderOn = entrySort === "prompt" && !deferredQuery.trim() && !deleting;
			const reorderIds = {}, reorders = {};
			for (const group of WORLD_BOOK_ENTRY_GROUPS) {
				const key = group.key, ids = groups[key].map(function (item) { return item.entry.ref; });
				reorderIds[key] = ids;
				reorders[key] = useListReorder({ ids: ids, enabled: reorderOn && ids.length > 1, onMove: function (id, beforeId) { moveEntry(key, id, beforeId); } });
			}
			const filterName = WORLD_BOOK_ENTRY_FILTERS.find(function (item) { return item[0] === filter; })[1];
			const filterMenu = h(ui.Popover, { label: (globalThis.__dshTavernT?.("common.51543d15") ?? "筛选条目"), className: "ap-filter-anchor",
				trigger: function (t) { return h(ui.Button, { className: "ap-icon-button", "data-on": filter !== "all" || undefined, "aria-label": filter === "all" ? (globalThis.__dshTavernT?.("common.51543d15") ?? "筛选条目") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.d246e184", { p0: filterName }) : ("筛选条目：" + filterName)), "aria-expanded": t.open, title: (globalThis.__dshTavernT?.("common.dcce9a14") ?? "筛选"), onClick: t.toggle }, h(ui.Glyph, { name: "filter" })); },
				content: function (close) {
					return WORLD_BOOK_ENTRY_FILTERS.map(function (item) {
						return h("button", { key: item[0], type: "button", role: "menuitemradio", "aria-checked": filter === item[0], className: "ap-menu-item ap-lamp-opt", "data-mode": item[0], onClick: function () { setFilter(item[0]); close(); } },
							h("span", { className: "ap-lamp-dot" }), h("span", { className: "ap-lamp-opt-name" }, item[1]), filter === item[0] ? h("span", { className: "ap-state-check" }, h(ui.Glyph, { name: "check" })) : null);
					});
				} });
			const tools = kit ? h(kit.Toolbar, { className: "dsh-wbd-tools", wrap: false,
				leading: h(kit.SearchInput, { label: (globalThis.__dshTavernT?.("common.50cd128d") ?? "搜索条目"), placeholder: (globalThis.__dshTavernT?.("worldbookDetail.df7533b0") ?? "搜索标题、内容或触发词"), value: query, onChange: event => setQuery(event.target.value), onClear: () => setQuery("") }),
				trailing: h(React.Fragment, null, filterMenu,
					h(ui.SortMenu, { sort: entrySort, onSort: changeEntrySort, sorts: WORLD_BOOK_ENTRY_SORTS, reversed: entrySortReversed, onReverse: setEntrySortReversed }),
					h(kit.IconButton, { name: "plus", label: (globalThis.__dshTavernT?.("worldbookDetail.ca62aa6b") ?? "新增条目"), disabled: pending > 0, onClick: addEntry }))
			}) : h("div", { className: "dsh-wbd-tools" },
				h(ui.PackSearchBox, { label: (globalThis.__dshTavernT?.("common.50cd128d") ?? "搜索条目"), placeholder: (globalThis.__dshTavernT?.("worldbookDetail.df7533b0") ?? "搜索标题、内容或触发词"), value: query, onChange: setQuery }),
				filterMenu,
				h(ui.SortMenu, { sort: entrySort, onSort: changeEntrySort, sorts: WORLD_BOOK_ENTRY_SORTS, reversed: entrySortReversed, onReverse: setEntrySortReversed }),
				h(ui.IconButton, { icon: "plus", label: (globalThis.__dshTavernT?.("worldbookDetail.ca62aa6b") ?? "新增条目"), disabled: pending > 0, onClick: addEntry }));
			const row = function (groupKey) {
				return function (item) {
					const entry = item.entry, open = openRefs.has(entry.ref);
					return h(WorldBookEntryRow, { key: entry.ref, entry: entry, selected: open, onOpen: function () { openEntry(entry.ref); },
						reorder: reorders[groupKey].row(entry.ref), menuItems: function (close) { return entryMenuItems(entry, groupKey, close); },
						onLamp: function (mode) { return patchEntry(entry.ref, worldBookLampPatch(mode)); }, menu: open ? entryMenu(entry, groupKey) : null }, open ? editor(entry) : null);
				};
			};
			const shownGroups = WORLD_BOOK_ENTRY_GROUPS.filter(function (group) { return groups[group.key].length; });
			const list = deleting ? h(PanelLoading, { shape: "fields", label: (globalThis.__dshTavernT?.("common.9ca32f98") ?? "正在保存…") })
				: !entries.length ? h(EmptyState, { noun: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目") })
				: !shownGroups.length ? h(EmptyState, { query: deferredQuery, filter: filter !== "all" ? filterName : "", noun: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目"), onClear: function () { setQuery(""); setFilter("all"); } })
				: shownGroups.map(function (group) {
					return h(ui.StageSection, { detail: true, key: group.key, level: 2, title: group.title, meta: groups[group.key].length, help: group.help, foldKey: "worldbook-detail:group:" + group.key, className: "dsh-wbd-group", reveal: narrowing },
						h(ui.WindowedItems, { className: "dsh-wbd-entries" + (reorders[group.key].dragging ? " is-dragging" : ""), label: group.title, items: groups[group.key], render: row(group.key) }));
				});
			const entryCount = narrowing ? groups.constant.length + groups.keyword.length + groups.off.length + groups.background.length + " / " + entries.length : entries.length;
			const keys = function (event) { if (event.key === "Escape" && !event.defaultPrevented && props.onBack && event.target === event.currentTarget) props.onBack(); };
			const body = h(React.Fragment, { key: conflict.epoch }, settings, cards,
				h(ui.StageSection, { detail: true, key: "entries", title: (globalThis.__dshTavernT?.("common.4e5f90ff") ?? "条目"), meta: entryCount, foldKey: "worldbook-detail:entries" }, tools, list));
			const Page = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.LibraryPage;
			return h(Page || "div", Page ? { className: "ap-ui dsh-wbd-detail" } : { className: "fork-tab-scroll dsh-wbd-detail-scroll" },
				h(Page ? tavernModernUi.UI.Stack : "section", { ...(Page ? { gap: 12, role: "region" } : {}), className: Page ? undefined : "ap-ui dsh-wbd-detail", "aria-label": title, tabIndex: -1, onKeyDown: keys }, head, notes, body),
				batchOpen ? h(WorldBookBatchLayoutModal, {
					key: conflict.epoch,
					saveNotes: saveNotes,
					bookName: title,
					entries: entries,
					bookChannel: currentBookChannel,
					pending: pending,
					deleting: deleting,
					onApplyOperations: applyBatchOperations,
					onClose: function () { setBatchOpen(false); }
				}) : null);
		}
