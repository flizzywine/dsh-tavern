		function createTavernDebugPrefixCommandsFeatureModule() {
			const COMMAND_NAMES = Object.freeze(["debug", "force"]);
			const COMMAND_NAME_SET = new Set(COMMAND_NAMES);

			function isOrderedSubsequence(name, query) {
				let qi = 0;
				for (let ni = 0; ni < name.length && qi < query.length; ni++) {
					if (name[ni] === query[qi]) qi++;
				}
				return qi === query.length;
			}

			function rankCandidateName(name, query) {
				if (name === query) return 0;
				if (name.startsWith(query)) return 1;
				if (name.includes(query)) return 2;
				if (isOrderedSubsequence(name, query)) return 3;
				return -1;
			}

			function buildCandidates() {
				const section = (globalThis.__dshTavernT?.("debugPrefixCommands.e10d5656") ?? "调试指令");
				return [
					{
						name: "debug",
						description: (globalThis.__dshTavernT?.("debugPrefixCommands.42cea7e3") ?? "调试模式：最高优先级执行指令（保留程序硬限制）"),
						section: section
					},
					{
						name: "force",
						description: (globalThis.__dshTavernT?.("debugPrefixCommands.4ce5b4c9") ?? "强制调试：最高优先级执行并绕过程序硬限制（保留派生联动）"),
						section: section
					}
				];
			}

			function filterCandidates(items, query) {
				const q = String(query || "").trim().toLowerCase();
				if (!q) return items.slice();
				const scored = [];
				for (let index = 0; index < items.length; index++) {
					const item = items[index];
					const rank = rankCandidateName(String(item && item.name || "").toLowerCase(), q);
					if (rank >= 0) scored.push({ item: item, rank: rank, index: index });
				}
				scored.sort(function (a, b) { return a.rank - b.rank || a.index - b.index; });
				return scored.map(function (entry) { return entry.item; });
			}

			function isSessionEligible(ctx, session) {
				if (!session || !session.sessionId) return false;
				const sessions = (ctx && typeof ctx.get === "function" ? ctx.get("sessions") : null) || (ctx && ctx.sessions);
				if (sessions && typeof sessions.subagentAddress === "function" && sessions.subagentAddress(session.sessionId) !== undefined) {
					return false;
				}
				return true;
			}

			function createSource(ctx) {
				// Registered as a plain-text '/' inputTrigger source (same pattern as DSH skills):
				// - Selecting a candidate returns `{ text: '/<name> ' }` so the composer inserts plain text with a trailing space.
				// - Intentionally omits `matchSpace` / `matchEnter` / `matchClaim` so submitting `/debug ...` or `/force ...`
				//   is never intercepted by host command routing and flows directly into normal foreground + background MVU turns.
				return {
					trigger: "/",
					name: "tavernDebug",
					order: 1,
					showGroupTitle: false,
					candidates: async function (session, req) {
						if (!isSessionEligible(ctx, session)) return [];
						if (req && req.position && req.position !== "leading") return [];
						if (req && req.signal && req.signal.aborted) return [];
						return filterCandidates(buildCandidates(), req ? req.query : "");
					},
					onPick: function (pick) {
						const name = pick && pick.candidate ? String(pick.candidate.name || "").trim() : "";
						if (!COMMAND_NAME_SET.has(name)) return undefined;
						return { text: "/" + name + " " };
					},
					lexicon: function (session) {
						return isSessionEligible(ctx, session) ? COMMAND_NAMES : undefined;
					}
				};
			}

			function register(input) {
				const ctx = input && input.ctx;
				if (!ctx || typeof ctx.effect !== "function") return;
				const inputTriggers = (typeof ctx.get === "function" ? ctx.get("inputTriggers") : null) || ctx.inputTriggers;
				if (!inputTriggers || typeof inputTriggers.registerSource !== "function") return;
				const source = createSource(ctx);
				ctx.effect(function () {
					return inputTriggers.registerSource(source);
				}, "dsh-tavern: debug prefix commands");
			}

			return Object.freeze({
				names: COMMAND_NAMES,
				buildCandidates: buildCandidates,
				filterCandidates: filterCandidates,
				createSource: createSource,
				register: register
			});
		}
		const debugPrefixCommandsFeature = createTavernDebugPrefixCommandsFeatureModule();
