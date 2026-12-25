		// Plugins a DSH card carries (Wiki「设计：dsh-card-format」): listed with the card, turned on
		// by the player, and confined to that card's games, here in the page as on the host.
		const tavernCardPluginScopes = (function () {
			// An absent owner means global only after old registrations have been removed
			// and the host has answered for the current graph (even if its rev is unchanged).
			let scopes = null, loading = null, needsSync = false, globals = null;
			// A library notice revokes permissions immediately. Suspend only the already mounted
			// surfaces of the current game; no render, panel lookup or delivery uses the old grants.
			let parked = null, draining = null, leaseWait = null;
			function finishLeases(confirmed = false) {
				const pending = leaseWait;
				leaseWait = null;
				pending?.finish(confirmed);
			}
			function pauseLeases(entries) {
				if (typeof tavernUiExtensions === "undefined" || !entries || !globals || !scopes || leaseWait || window.document?.visibilityState === "hidden") return;
				leaseWait = tavernUiExtensions.parkLeases?.((id, target) => {
					if (!entries.has(id)) return;
					const global = globals.has(id), path = !global && draftPath(target);
					if (!global && !path) return;
					let same = true;
					const stop = !global ? liveTavernView.subscribe(target, () => {
						if (draftPath(target) !== path) same = false;
					}, [["card", "path"]], { deferLoad: true }) : undefined;
					const current = () => global || (same && draftPath(target) === path);
					return { stop, path, current, valid: (revisions, owners, bindings) => current() && revisions.has(id) && revisions.get(id) === entries.get(id)
						&& (global ? owners.has(id) : bindings[id]?.includes(path)) };
				});
			}
			const resets = new Map();
			function draftPath(session) {
				const view = liveTavernView.getSnapshot(session).view, path = view?.card?.path;
				// The new-card workspace has an explicit empty path, unlike a missing view.
				if (path === "" && view.mode === "card") return "";
				return typeof path === "string" && path ? path : null;
			}
			// A superseded read can disqualify an owner, never grant it back. Only the
			// last complete pair of reads may release the remaining surfaces and replies.
			function narrowDrafts(reply) {
				if (!parked && !leaseWait) return;
				if (!reply.settled || !reply.scopes || !reply.globalOwners || !reply.graph) {
					finishLeases();
					return finishDrafts();
				}
				const revisions = new Map(reply.graph.entries.map(row => [row.id, row.rev]));
				const owners = new Set(reply.globalOwners);
				leaseWait?.narrow(revisions, owners, reply.scopes);
				if (!parked) return;
				const { session, path, entries, globals, retained } = parked;
				if (path === null || draftPath(session) !== path || (path === "" && window.document?.visibilityState !== "visible")) return finishDrafts();
				const count = retained.size;
				for (const id of retained) {
					const granted = globals.has(id) ? owners.has(id) : path !== "" && reply.scopes[id]?.includes(path);
					if (!granted || !revisions.has(id) || revisions.get(id) !== entries.get(id)) retained.delete(id);
				}
				if (count !== retained.size && parked.focused) notify();
			}
			function finishDrafts(confirmed = false) {
				const ticket = parked;
				if (!ticket) return;
				parked = null;
				if (confirmed) draining = ticket;
				else ticket.stopWorkspace?.();
				for (const id of ticket.entries.keys()) {
					if (!confirmed || !ticket.retained.has(id)) resets.set(id, (resets.get(id) || 0) + 1);
				}
				ticket.done();
				if (!confirmed && ticket.focused) notify();
				ticket.restoreFocus?.(confirmed);
				if (confirmed && ticket.resume && window.document?.visibilityState !== "hidden") return deliverLeases => ticket.resume(ticket.retained, deliverLeases);
			}
			function interrupt(ticket) {
				if (ticket === parked) return finishDrafts();
				if (ticket !== draining) return;
				draining = null;
				for (const id of ticket.retained) resets.set(id, (resets.get(id) || 0) + 1);
				ticket.retained.clear();
			}
			function captureFocus(session, path) {
				const doc = window.document, node = doc?.activeElement;
				if (!node?.matches('textarea,input') || !node.closest('[data-plugin-draft]')) return;
				const range = typeof node.selectionStart === 'number' ? [node.selectionStart, node.selectionEnd, node.selectionDirection] : null;
				// A later blur back to body must not undo the player's deliberate focus change.
				let moved = false;
				const leave = () => { moved = true; };
				doc.addEventListener('focusin', leave, true);
				doc.addEventListener('pointerdown', leave, true);
				return function restore(confirmed) {
					const clear = () => {
						doc.removeEventListener('focusin', leave, true);
						doc.removeEventListener('pointerdown', leave, true);
					};
					if (!confirmed) return clear();
					window.requestAnimationFrame(() => {
						// A second refresh can hide the same editor before this frame.
						// Transfer the selection and the original user-movement guard together.
						if (moved || !node.isConnected || doc.activeElement !== doc.body) return clear();
						if (parked) {
							if (parked.session !== session || parked.path !== path || parked.restoreFocus) return clear();
							parked.restoreFocus = restore;
							return;
						}
						clear();
						if (!node.getClientRects().length) return;
						node.focus({ preventScroll: true });
						if (range) node.setSelectionRange(...range);
					});
				};
			}
			const listeners = new Set(), toggles = new Set();
			function notify() { Array.from(listeners).forEach(listener => listener()); }
			function publish(next) {
				// The toggle changes all bindings on one card. Never hide another card or a global.
				if (next && toggles.size) {
					const blocked = new Set(Array.from(toggles, write => write.path));
					next = Object.fromEntries(Object.entries(next).map(([owner, cards]) => [owner, cards.filter(path => !blocked.has(path))]));
				}
				if (scopes === next) return;
				scopes = next;
				notify();
			}
			function load(options) {
				// After a partial sync, a scope read alone cannot repair registrations.
				if (needsSync || syncTavernPagePlugins) return syncTavernPagePlugins?.({ ...options, join: true });
				if (loading) return loading;
				loading = rpc("cardPluginScopes").then(function (reply) {
					if (!needsSync) publish(reply.scopes);
				}, function () {}).finally(function () { loading = null; });
				return loading;
			}
			return {
				load: load,
				park(session, entries, resourceRefresh) {
					const hidden = window.document?.visibilityState === "hidden";
					if (hidden && parked) parked.resume = null;
					if (parked?.focused && (hidden || !resourceRefresh)) {
						parked.focused = null;
						notify();
					}
					if (!session || !entries || !scopes || !globals || parked) return;
					const path = draftPath(session);
					const retained = new Set(Array.from(entries.keys()).filter(id => tavernPluginAllowed(id, session)));
					const continuous = () => draining === ticket && draftPath(session) === path;
					const resume = !hidden && typeof tavernUiExtensions !== "undefined" && tavernUiExtensions.parkReplies?.(session, continuous);
					let done;
					const pending = new Promise(resolve => { done = resolve; });
					const active = window.document?.activeElement;
					const focused = resourceRefresh && !hidden && path && active?.matches('textarea,input') ? active.closest('[data-plugin-draft]') : null;
					const ticket = { session, path, entries, globals, retained, pending, done, resume, focused, restoreFocus: captureFocus(session, path),
						Wait() { if (parked?.session === session) throw parked.pending; return null; } };
					parked = ticket;
					if (path === "" && hidden) return finishDrafts();
					// Returning to the same path cannot undo an interruption, including during delivery.
					const check = () => {
						if (draftPath(session) !== path || (path === "" && window.document?.visibilityState !== "visible")) interrupt(ticket);
					};
					const off = liveTavernView.subscribe?.(session, check, [["mode"], ["card", "path"]], { deferLoad: true });
					if (path === "") window.document.addEventListener("visibilitychange", check);
					ticket.stopWorkspace = () => {
						off?.();
						if (path === "") window.document.removeEventListener("visibilitychange", check);
					};
				},
				narrowDrafts,
				cancelDrafts() {
					if (draining) interrupt(draining);
					finishDrafts();
				},
				pauseLeases, finishLeases,
				focusedDraft(session, owner) {
					return parked && parked.session === session && parked.retained.has(owner) ? parked.focused : null;
				},
				surface(session, owner) {
					const path = session && draftPath(session), reset = resets.get(owner);
					return { Wait: parked?.session === session ? parked.Wait : null,
						current: () => resets.get(owner) === reset && draftPath(session) === path, key: JSON.stringify([session, path, owner, reset]) };
				},
				beginToggle(path) {
					leaseWait?.block(path);
					if (parked?.path === path) {
						for (const id of parked.retained) if (!parked.globals.has(id)) parked.retained.delete(id);
						if (parked.focused) notify();
					}
					const write = { path };
					const block = () => { toggles.add(write); publish(scopes); };
					if (scopes && Object.values(scopes).some(cards => cards.includes(path))) ReactDOM.flushSync(block);
					else block();
					return function () {
						toggles.delete(write);
						window.dispatchEvent(new CustomEvent('dsh-tavern-card-plugins-changed', { detail: { toggle: path } }));
					};
				},
				invalidate: function (keep) { needsSync = true; if (!keep) publish(null); },
				needsSync: function () { return needsSync; },
				retainDuringSync(reply, kept) {
					// Only subtract: a card can revoke access without changing the bundle. Grants wait for afterSync.
					if (!scopes || !globals) return publish(null);
					globals = new Set(reply.globalOwners.filter(id => globals.has(id) && kept.has(id)));
					publish(Object.fromEntries(Object.entries(scopes).filter(([id]) => kept.has(id)).map(([id, cards]) =>
						[id, cards.filter(path => reply.scopes[id]?.includes(path))])));
				},
				async afterSync(current, before, signature, narrowSnapshot) {
					// The host shares concurrent scope reads. Drain any pre-change read first.
					if (loading) await loading.catch(() => {});
					if (!current()) return;
					let legacy;
					if (!before.scopes) {
						loading = rpc("cardPluginScopes");
						try { legacy = await loading; } finally { loading = null; }
						if (!current()) return;
					}
					const after = await rpc('pagePluginGraph');
					narrowSnapshot(after);
					if (!current()) return;
					if (!after.settled || signature(before.graph) !== signature(after.graph)) throw new Error('Plugin graph changed');
					if (before.scopes && (!after.scopes || !after.globalOwners)) throw new Error('Plugin snapshot missing');
					// Both missing: legacy compatibility only, not proof of identity.
					if (globals || before.globalOwners || after.globalOwners) {
						const confirmed = new Set(after.globalOwners);
						globals = new Set((before.globalOwners || []).filter(id => confirmed.has(id)));
					}
					needsSync = false;
					const ticket = parked, resume = finishDrafts(true);
					try {
						publish(after.scopes || legacy.scopes);
						if (!current()) return;
						if (resume) resume(() => finishLeases(true));
						else finishLeases(true);
					} finally {
						draining = null;
						ticket?.stopWorkspace?.();
					}
				},
				subscribe: function (listener) { listeners.add(listener); if (!scopes) void load(); return function () { listeners.delete(listener); }; },
				get: function (owner) {
					if (owner !== undefined && scopes && globals && !globals.has(owner) && !Array.isArray(scopes[owner])) return null;
					return scopes;
				}
			};
		})();

		// A card's plugins enabled or removed while this page is open (a card imported or deleted, 卡内插件 turned on or off):
		// the page loads or unloads their browser halves now, from the host's client graph (pagePluginGraph), so a game card
		// imported here plays without a page refresh. One request at a time; a change during it asks once more after.
		let syncTavernPagePlugins;
		function followTavernPagePlugins(ctx) {
			ctx.inject(["modules", "sessions"], function (child) {
				const entries = child.modules.entries;
				let asking = null, again = null, stopped = false, warned = false, appliedSignature = "";
				let confirmedEntries = null;
				// Either read can revoke live access, even if a queued wake or a graph change prevents confirmation.
				function narrowSnapshot(reply) {
					if (stopped) return null;
					tavernCardPluginScopes.narrowDrafts(reply);
					if (!confirmedEntries || !reply.settled || !reply.graph || !reply.scopes || !reply.globalOwners) return null;
					const kept = new Set(reply.graph.entries.filter(row => confirmedEntries.has(row.id) && confirmedEntries.get(row.id) === row.rev).map(row => row.id));
					tavernCardPluginScopes.retainDuringSync(reply, kept);
					return kept;
				}
				function graphSignature(graph) {
					if (!graph || !Array.isArray(graph.entries)) return "";
					return graph.entries.map(row => String(row.id || "") + "\0" + String(row.rev || "")).join("\n");
				}
				function clearWarning() {
					if (warned) tavernErrorHub.resolve("插件界面");
					warned = false;
				}
				async function applyGraph(reply) {
					const kept = narrowSnapshot(reply);
					if (!isCurrent()) return;
					if (!reply.graph) throw new Error("Plugin graph unavailable");
					const host = child.modules.manifest?.modules?.find(row => row.id === "dsh-tavern-plugin");
					if (host && !reply.graph.entries.some(row => row.id === host.id && row.rev === host.rev)) {
						throw new Error("Tavern client changed");
					}
					const nextSignature = graphSignature(reply.graph);
					const existingFailures = entries.state?.getSnapshot().failures;
					const healthy = !entries.releaseChange?.getSnapshot() && !existingFailures?.length;
					const unchanged = healthy && appliedSignature && nextSignature === appliedSignature;
					// A pending host has no new bindings. Leave the current view (or forced invalidation) intact.
					if (unchanged && !reply.settled) throw new Error("Plugin sync incomplete");
					if (!unchanged) {
						if (!healthy || !kept) {
							confirmedEntries = null;
							tavernCardPluginScopes.cancelDrafts();
							tavernCardPluginScopes.invalidate();
						}
						// A failed or superseded sync may already have replaced some fibers.
						appliedSignature = "";
						await entries.sync(reply.graph);
						const failures = entries.state?.getSnapshot().failures;
						if (!reply.settled || entries.releaseChange?.getSnapshot() || failures?.length) {
							throw new Error("Plugin sync incomplete", { cause: failures });
						}
					}
					await tavernCardPluginScopes.afterSync(isCurrent, reply, graphSignature, narrowSnapshot);
					if (!isCurrent()) return;
					appliedSignature = nextSignature;
					if (!unchanged) confirmedEntries = new Map(reply.graph.entries.map(row => [row.id, row.rev]));
					clearWarning();
					if (!unchanged) window.dispatchEvent(new CustomEvent("dsh-tavern-plugin-graph-applied"));
				}
				function isCurrent() { return !stopped && !again; }
				function refresh({ keep = false, join = false, library = false } = {}) {
					if (stopped) return;
					if (!keep && !join) {
						if (window.document?.visibilityState === "hidden") tavernCardPluginScopes.finishLeases();
						else tavernCardPluginScopes.pauseLeases(confirmedEntries);
					}
					if (!keep && !join && !library) tavernCardPluginScopes.cancelDrafts();
					if (asking) {
						// Scope readers can join. A missing game view at start may postdate the in-flight graph.
						if (join) return asking;
						// A queued session or installation change takes priority over quiet refreshes.
						again = { keep: keep && (!again || again.keep), library: library || again?.library };
						tavernCardPluginScopes.invalidate(keep);
						return asking;
					}
					asking = rpc("pagePluginGraph").then(applyGraph)
						.catch(function (error) {
							console.warn("dsh-tavern: 卡内插件的界面部分没有载入", error);
							if (!stopped) {
								tavernCardPluginScopes.cancelDrafts();
								tavernCardPluginScopes.finishLeases();
							}
							if (stopped || warned || again) return;
							warned = true;
							tavernErrorHub.report("插件界面", "插件界面未能完成更新。请先保存未发送的输入，再刷新页面。");
						})
						.finally(function () {
							asking = null;
							if (again) { const queued = again; again = null; return refresh(queued); }
						});
					tavernCardPluginScopes.invalidate(keep);
					return asking;
				}
				function follow(event) { refresh({ keep: Boolean(event.detail?.toggle) }); }
				function onWake(event) {
					if (window.document?.visibilityState === "hidden" || (event.type === "pageshow" && !event.persisted)) return;
					// A wake is not evidence of a new graph. Keep drafts and subscriptions until applyGraph knows.
					refresh({ keep: true });
				}
				function onData(event) {
					if (!tavernDataChangeAffects(event, ["cards"])) return;
					// Resource editors refresh card associations. Card imports and unknown changes must still hide the panel.
					const source = event.detail?.source;
					tavernCardPluginScopes.park(tavernMainSessionId(child.sessions), confirmedEntries, source === "worldbooks" || source === "resources");
					refresh({ library: true });
				}
				child.effect(function () {
					syncTavernPagePlugins = refresh;
					if (tavernCardPluginScopes.needsSync()) refresh();
					let current = tavernMainSessionId(child.sessions);
					const unsubscribe = child.sessions.list.subscribe(function () {
						const next = tavernMainSessionId(child.sessions);
						if (next === current) return;
						current = next;
						tavernCardPluginScopes.cancelDrafts();
						if (next) refresh();
					});
					window.addEventListener("dsh-tavern-card-plugins-changed", follow);
					window.addEventListener("dsh-tavern-user-plugins-changed", follow);
					window.addEventListener("dsh-tavern-data-changed", onData);
					window.addEventListener("online", onWake);
					window.addEventListener("pageshow", onWake);
					window.document?.addEventListener("visibilitychange", onWake);
					return function () {
						syncTavernPagePlugins = undefined;
						stopped = true;
						tavernCardPluginScopes.finishLeases();
						tavernCardPluginScopes.cancelDrafts();
						if (asking) tavernCardPluginScopes.invalidate();
						clearWarning();
						unsubscribe();
						window.removeEventListener("dsh-tavern-card-plugins-changed", follow);
						window.removeEventListener("dsh-tavern-user-plugins-changed", follow);
						window.removeEventListener("dsh-tavern-data-changed", onData);
						window.removeEventListener("online", onWake);
						window.removeEventListener("pageshow", onWake);
						window.document?.removeEventListener("visibilitychange", onWake);
					};
				}, "dsh-tavern: card plugin browser halves");
			});
		}

		/** Whether a plugin may show itself in this game: everything does, except a card plugin outside the cards it is bound to. */
		function tavernPluginAllowed(owner, sessionId) {
			const scopes = tavernCardPluginScopes.get(owner);
			if (!scopes) return false; // not known yet: this may be another card's plugin
			const cards = scopes[owner];
			if (!Array.isArray(cards)) return true; // an empty list is a card plugin with no live binding: shown nowhere
			if (!sessionId) return false;
			const view = liveTavernView.getSnapshot(sessionId).view;
			return Boolean(view?.card?.path && cards.indexOf(view.card.path) >= 0);
		}
		function useTavernCardPluginScopes(surface) {
			const snapshot = React.useSyncExternalStore(tavernCardPluginScopes.subscribe, surface
				? () => tavernCardPluginScopes.focusedDraft(surface.sessionId, surface.owner)
				: tavernCardPluginScopes.get);
			return surface ? { ...tavernCardPluginScopes.surface(surface.sessionId, surface.owner), focused: snapshot } : snapshot;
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
				const finish = tavernCardPluginScopes.beginToggle(path);
				try {
					const reply = await rpc("setCardPlugins", { path: path, enabled: !enabled });
					setPlugins(reply.plugins || []);
					setMessage(enabled ? (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用") : (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用"));
				} catch (error) {
					setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("cardPlugins.4d563366", { p0: String(error.message || error) }) : ("失败：" + String(error.message || error))));
					// The write may have committed even if its response was lost.
					const state = await rpc('cardPlugins', {path}).catch(() => null);
					if (state) setPlugins(state.plugins);
				} finally { finish(); setBusy(false); }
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
