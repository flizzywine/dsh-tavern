		function rpcWithTimeout(method, args, sessionId) {
			const controller = new AbortController();
			const timer = window.setTimeout(function () { controller.abort(); }, 15000);
			return rpc(method, args, sessionId, { signal: controller.signal }).catch(function (error) {
				if (controller.signal.aborted) throw new Error((globalThis.__dshTavernT?.("main.9ac7fd86") ?? "读取超时，请重新读取"));
				throw error;
			}).finally(function () { window.clearTimeout(timer); });
		}

		function worldBookCatalogDiagnostic(result) {
			const diagnostics = result && Array.isArray(result.diagnostics) ? result.diagnostics : [];
			if (!diagnostics.length) return "";
			return (globalThis.__dshTavernT?.("main.04c7018c") ?? "已跳过 ") + diagnostics.length + (globalThis.__dshTavernT?.("main.f3e24d58") ?? " 个损坏资源：\n") + diagnostics.map(function (item) { return String(item.path || (globalThis.__dshTavernT?.("main.099d8850") ?? "未知资源")) + "：" + String(item.message || (globalThis.__dshTavernT?.("main.0bc1dc2c") ?? "无法读取")); }).join("\n");
		}

		// Where a world book comes from, as the sidebar, the card library and the world book library all say it: a card's own
		// book names its card (本卡自带 on that card's page); a standalone book names the cards bound to it (the catalog's
		// boundCards; on a card's page that card is implied), and says nothing when no card uses it.
		function worldBookSourceLabel(item, currentCardPath) {
			if (item.kind === "card") {
				if (currentCardPath && item.cardPath === currentCardPath) return (globalThis.__dshTavernT?.("common.0120d1e8") ?? "本卡自带");
				const owner = item.cardName || item.cardPath;
				return (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookLibrary.d1edc1c8", { p0: owner }) : ("内置于 " + owner));
			}
			const linked = (item.boundCards || []).filter(function (card) { return card.path !== currentCardPath; });
			if (!linked.length) return "";
			const first = linked[0].name || linked[0].path;
			if (linked.length === 1) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.849902e9", { p0: first }) : ("关联：" + first));
			return (globalThis.__dshTavernT ? globalThis.__dshTavernT("main.cfce53eb", { p0: first, p1: linked.length }) : ("关联：" + first + " 等 " + linked.length + " 张"));
		}

		function notifyTavernDataChanged(kinds, source) {
			const changedKinds = Array.isArray(kinds) ? kinds.filter(Boolean) : [];
			window.dispatchEvent(new CustomEvent("dsh-tavern-data-changed", { detail: { kinds: changedKinds, source: String(source || "") } }));
		}

		function tavernDataChangeAffects(event, kinds, owner) {
			const detail = event && event.detail && typeof event.detail === "object" ? event.detail : null;
			if (!detail || !Array.isArray(detail.kinds) || detail.kinds.length === 0) return true;
			if (owner && detail.source === owner) return false;
			const expected = Array.isArray(kinds) ? kinds : [];
			return detail.kinds.indexOf("*") >= 0 || expected.some(function (kind) { return detail.kinds.indexOf(kind) >= 0; });
		}
		async function downloadSessionDiagnostics(args, sessionId) {
			const result = await rpc("exportSessionDiagnostics", args, sessionId);
			downloadTavernBlob(new Blob([result.text], { type: "application/json;charset=utf-8" }), result.filename);
		}
