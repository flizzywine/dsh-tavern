		// Plugins a DSH card carries (Wiki「设计：dsh-card-format」): listed with the card, turned on
		// by the player, and confined to that card's games, here in the page as on the host.
		const tavernCardPluginScopes = (function () {
			// null until the host has answered: until then any plugin may be another card's.
			// A failed read keeps what was known; the next subscriber or change asks again.
			let scopes = null, loading = null;
			const listeners = new Set();
			function load() {
				if (loading) return loading;
				loading = rpc("cardPluginScopes").then(function (reply) {
					scopes = reply && reply.scopes || {};
					Array.from(listeners).forEach(function (listener) { listener(); });
				}, function () {}).finally(function () { loading = null; });
				return loading;
			}
			if (typeof window.addEventListener === "function") {
				window.addEventListener("dsh-tavern-card-plugins-changed", function () { void load(); });
				// Importing or deleting a card moves its plugin's scope; a stale copy hides that plugin in the new card's games.
				window.addEventListener("dsh-tavern-data-changed", function (event) { if (tavernDataChangeAffects(event, ["cards"])) void load(); });
			}
			return {
				load: load,
				subscribe: function (listener) { listeners.add(listener); if (!scopes) void load(); return function () { listeners.delete(listener); }; },
				get: function () { return scopes; }
			};
		})();

		// A card's plugins enabled or removed while this page is open (a card imported or deleted, 卡内插件 turned on or off):
		// the page loads or unloads their browser halves now, from the host's client graph (pagePluginGraph), so a game card
		// imported here plays without a page refresh. One request at a time; a change during it asks once more after.
		let syncTavernPagePlugins;
		function followTavernPagePlugins(ctx) {
			ctx.inject(["modules", "sessions"], function (child) {
				const entries = child.modules.entries;
				let asking = null, again = false, stopped = false, warned = false, appliedSignature = "";
				function graphSignature(graph) {
					if (!graph || !Array.isArray(graph.entries)) return "";
					return graph.entries.map(row => String(row.id || "") + "\0" + String(row.rev || "")).join("\n");
				}
				function clearWarning() {
					if (warned) tavernErrorHub.resolve("插件界面");
					warned = false;
				}
				async function applyGraph(reply) {
					if (stopped || !reply.graph) return;
					const host = child.modules.manifest?.modules?.find(row => row.id === "dsh-tavern-plugin");
					if (host && !reply.graph.entries.some(row => row.id === host.id && row.rev === host.rev)) {
						throw new Error("Tavern client changed");
					}
					const nextSignature = graphSignature(reply.graph);
					const existingFailures = entries.state?.getSnapshot().failures;
					if (appliedSignature && nextSignature === appliedSignature && reply.settled
						&& !entries.releaseChange?.getSnapshot() && !existingFailures?.length) {
						clearWarning();
						return;
					}
					// DSH prefetches changed revisions, disposes their old fibers (including
					// tavernUi registrations), then activates the replacements.
					await entries.sync(reply.graph);
					const failures = entries.state?.getSnapshot().failures;
					if (!reply.settled || entries.releaseChange?.getSnapshot() || failures?.length) {
						throw new Error("Plugin sync incomplete", { cause: failures });
					}
					appliedSignature = nextSignature;
					clearWarning();
					window.dispatchEvent(new CustomEvent("dsh-tavern-plugin-graph-applied"));
				}
				function follow() {
					if (stopped) return;
					if (asking) { again = true; return asking; }
					asking = rpc("pagePluginGraph").then(applyGraph)
						.catch(function (error) {
							console.warn("dsh-tavern: 卡内插件的界面部分没有载入", error);
							if (stopped || warned || again) return;
							warned = true;
							tavernErrorHub.report("插件界面", "插件界面未能完成更新。请先保存未发送的输入，再刷新页面。");
						})
						.finally(function () { asking = null; if (again) { again = false; return follow(); } });
					return asking;
				}
				function onData(event) { if (tavernDataChangeAffects(event, ["cards"])) follow(); }
				child.effect(function () {
					syncTavernPagePlugins = follow;
					let current = tavernMainSessionId(child.sessions);
					const unsubscribe = child.sessions.list.subscribe(function () {
						const next = tavernMainSessionId(child.sessions);
						if (next === current) return;
						current = next;
						if (next) follow();
					});
					window.addEventListener("dsh-tavern-card-plugins-changed", follow);
					window.addEventListener("dsh-tavern-user-plugins-changed", follow);
					window.addEventListener("dsh-tavern-data-changed", onData);
					return function () {
						syncTavernPagePlugins = undefined;
						stopped = true;
						clearWarning();
						unsubscribe();
						window.removeEventListener("dsh-tavern-card-plugins-changed", follow);
						window.removeEventListener("dsh-tavern-user-plugins-changed", follow);
						window.removeEventListener("dsh-tavern-data-changed", onData);
					};
				}, "dsh-tavern: card plugin browser halves");
			});
		}

		/** Whether a plugin may show itself in this game: everything does, except a card plugin outside the cards it is bound to. */
		function tavernPluginAllowed(owner, sessionId) {
			const scopes = tavernCardPluginScopes.get();
			if (!scopes) return false; // not known yet: this may be another card's plugin
			const cards = scopes[owner];
			if (!Array.isArray(cards)) return true; // an empty list is a card plugin with no live binding: shown nowhere
			if (!sessionId) return false;
			const view = liveTavernView.getSnapshot(sessionId).view;
			return Boolean(view && view.card && cards.indexOf(view.card.path) >= 0);
		}
		function useTavernCardPluginScopes() {
			return React.useSyncExternalStore(tavernCardPluginScopes.subscribe, tavernCardPluginScopes.get);
		}

		/** A card's own plugins and the actions on them: turn them all on or off, update one from a newer ZIP. */
		function useTavernCardPlugins(path) {
			const [plugins, setPlugins] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [message, setMessage] = React.useState("");
			const fileInput = React.useRef(null);
			const updating = React.useRef("");
			React.useEffect(function () {
				let active = true;
				setPlugins(null); setMessage("");
				rpc("cardPlugins", { path: path }).then(function (reply) { if (active) setPlugins(reply.plugins || []); }, function () { if (active) setPlugins([]); });
				return function () { active = false; };
			}, [path]);
			const enabled = Boolean(plugins && plugins.length) && plugins.every(function (plugin) { return plugin.enabled; });
			async function toggle() {
				setBusy(true); setMessage("");
				try {
					const reply = await rpc("setCardPlugins", { path: path, enabled: !enabled });
					setPlugins(reply.plugins || []);
					window.dispatchEvent(new CustomEvent("dsh-tavern-card-plugins-changed"));
					setMessage(enabled ? (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用") : (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用"));
				} catch (error) { setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPlugins.4d563366", { p0: String(error.message || error) }) : ("失败：" + String(error.message || error)))); }
				finally { setBusy(false); }
			}
			// A newer version of one plugin from its ZIP (or a .dshcard carrying it): preview, confirm, replace.
			async function update(event) {
				const file = event.target.files && event.target.files[0], pluginName = updating.current;
				event.target.value = "";
				if (!file) return;
				setBusy(true); setMessage("");
				try {
					const response = await fetch("/api/dsh-tavern/card-upload?purpose=card-plugin-update", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
					let reply = null;
					try { reply = await response.json(); } catch (_error) {}
					if (!reply || !reply.ok) throw new Error(reply && reply.error || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4de32a66", { p0: response.status }) : ("上传失败（HTTP " + response.status + "）")));
					const preview = await rpc("previewCardPluginUpdate", { path: path, pluginName: pluginName, uploadId: reply.uploadId });
					const changed = preview.changes.length;
					const ok = await askTavernConfirm((globalThis.__dshTavernT?.("cardPlugins.150175cc") ?? "把插件 ") + preview.pluginName + (globalThis.__dshTavernT?.("cardPlugins.c43efc17") ?? " 从 ") + (preview.before.version || "？") + (globalThis.__dshTavernT?.("cardPlugins.a84bfd4f") ?? " 更新到 ") + (preview.after.version || "？") + "？" +
						(changed ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPlugins.7176fd68", { p0: changed }) : ("有 " + changed + " 个文件不同。")) : (globalThis.__dshTavernT?.("cardPlugins.25015fe5") ?? "文件内容相同。")) + (globalThis.__dshTavernT?.("cardPlugins.72156795") ?? "插件会运行在你的电脑上，只用信任的作者发布的版本。"), { confirmText: (globalThis.__dshTavernT?.("common.d9db02d0") ?? "更新") });
					if (!ok) return;
					const result = await rpc("updateCardPlugin", { path: path, inspectionId: preview.inspectionId, acceptPluginRisk: true });
					const next = await rpc("cardPlugins", { path: path });
					setPlugins(next.plugins || []);
					window.dispatchEvent(new CustomEvent("dsh-tavern-card-plugins-changed"));
					setMessage((globalThis.__dshTavernT?.("cardPlugins.602b1a04") ?? "已更新到 ") + (result.afterVersion || (globalThis.__dshTavernT?.("cardPlugins.b0b92708") ?? "新版本")) + (result.restartRequired ? (globalThis.__dshTavernT?.("cardPlugins.de265152") ?? "，重启 DSH 后生效") : result.reloaded ? (globalThis.__dshTavernT?.("cardPlugins.77a52dac") ?? "，插件已重新加载。界面仍显示旧版时可刷新当前页面。") : ""));
				} catch (error) { setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPlugins.4d563366", { p0: String(error.message || error) }) : ("失败：" + String(error.message || error)))); }
				finally { setBusy(false); }
			}
			function chooseUpdate(plugin) {
				updating.current = plugin.name;
				if (fileInput.current) fileInput.current.click();
			}
			const fileField = React.createElement("input", { ref: fileInput, type: "file", accept: ".zip,.dshcard,application/zip", hidden: true, onChange: update });
			return { plugins: plugins, enabled: enabled, busy: busy, message: message, toggle: toggle, chooseUpdate: chooseUpdate, fileField: fileField };
		}

		const TAVERN_CARD_PLUGINS_HELP = (globalThis.__dshTavernT?.("cardPlugins.443e36ee") ?? "只在这张卡的游戏里生效。") + (globalThis.__dshTavernT?.("cardPlugins.72156795") ?? "插件运行在你的电脑上，只启用信任的作者发布的插件。");

		/** The card's plugins as rows: name, what it does, on or off, 更新…. */
		function tavernCardPluginRows(state) {
			const h = React.createElement;
			return h("ul", { className: "dsh-card-plugins", "aria-label": (globalThis.__dshTavernT?.("cardPlugins.9f90c156") ?? "卡内插件") }, state.plugins.map(function (plugin) {
				return h("li", { key: plugin.folder, className: "dsh-card-plugin-row" },
					h("span", { className: "dsh-card-plugin-text" }, h("span", { className: "dsh-card-book-name" }, plugin.name), plugin.purpose ? h("span", { className: "dsh-card-plugin-purpose" }, plugin.purpose) : null),
					h("span", { className: "dsh-card-plugin-state" + (plugin.enabled ? "" : " off") }, plugin.enabled ? (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用") : (globalThis.__dshTavernT?.("cardPlugins.8bb38ef0") ?? "未启用")),
					h("button", { type: "button", className: "dsh-tavern-btn", disabled: state.busy, title: (globalThis.__dshTavernT?.("cardPlugins.a0d4c317") ?? "上传插件的新版本"), onClick: function () { state.chooseUpdate(plugin); } }, (globalThis.__dshTavernT?.("cardPlugins.bba96405") ?? "更新…")));
			}));
		}
		function tavernCardPluginsToggle(state) {
			return React.createElement("button", { type: "button", className: "dsh-tavern-btn", disabled: state.busy, onClick: state.toggle }, state.enabled ? (globalThis.__dshTavernT?.("common.d989e551") ?? "停用") : (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用"));
		}

		/** The card page's 卡内插件 section, one of the page's sections; nothing when the card carries no plugin. */
		function TavernCardPluginsSection(props) {
			const h = React.createElement, state = useTavernCardPlugins(props.path);
			if (!state.plugins || !state.plugins.length) return null;
			return h(packUi.StageSection, { title: (globalThis.__dshTavernT?.("cardPlugins.9f90c156") ?? "卡内插件"), meta: state.plugins.length, foldKey: "card-detail:card-plugins", help: TAVERN_CARD_PLUGINS_HELP, action: tavernCardPluginsToggle(state) },
				tavernCardPluginRows(state), state.fileField,
				state.message ? h("p", { role: "status", className: "dsh-card-plugin-message" }, state.message) : null);
		}
