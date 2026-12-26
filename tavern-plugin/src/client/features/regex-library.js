        // Regex manager: global rules plus the conversation's preset/card rules.
        // Preset/card switches are conversation overrides and never rewrite the source file.
        const REGEX_PLACEMENTS = [
            { id: 1, label: (globalThis.__dshTavernT?.("regexLibrary.a10aaeea") ?? "用户输入") },
            { id: 2, label: (globalThis.__dshTavernT?.("regexLibrary.38fc90d5") ?? "AI 输出") },
            { id: 3, label: (globalThis.__dshTavernT?.("regexLibrary.27af655e") ?? "斜杠命令") },
            { id: 5, label: (globalThis.__dshTavernT?.("common.fb67f57f") ?? "世界书") },
            { id: 6, label: (globalThis.__dshTavernT?.("regexLibrary.c9d3b085") ?? "推理") }
        ];
        const REGEX_SAMPLE = [
            (globalThis.__dshTavernT?.("regexLibrary.d9ac3309") ?? "【章节】3"),
            "",
            (globalThis.__dshTavernT?.("regexLibrary.05904d78") ?? "【旁白】雨声贴着窗棂滑下去，像有人在玻璃外面数着拍子。"),
            "",
            (globalThis.__dshTavernT?.("regexLibrary.1b8bf9ff") ?? "<thinking>她大概会问灯塔的事，先埋一个线索，不要一次说完。</thinking>"),
            "",
            (globalThis.__dshTavernT?.("regexLibrary.8f45c5b8") ?? "「你终于来了。」她把灯芯挑亮了一点，火苗在玻璃罩里抖了抖。"),
            "",
            "<!--LOG: settlement ok · affection +1-->",
            "",
            "[[VAR:affection=37]]",
            "",
            "<!--STATE_BEGIN-->",
            (globalThis.__dshTavernT?.("regexLibrary.fb0bf51c") ?? "地点：灯塔二层"),
            (globalThis.__dshTavernT?.("regexLibrary.e3c0a58f") ?? "时间：雨夜"),
            (globalThis.__dshTavernT?.("regexLibrary.f91a09ad") ?? "天气：暴雨"),
            "<!--STATE_END-->",
            "",
            (globalThis.__dshTavernT?.("regexLibrary.cd6290c2") ?? "<details><summary>选项</summary>"),
            (globalThis.__dshTavernT?.("regexLibrary.6275d878") ?? "1. 问她为什么把灯留给你"),
            (globalThis.__dshTavernT?.("regexLibrary.b358b80d") ?? "2. 先检查窗台上的水痕"),
            "</details>"
        ].join("\n");

        function regexCompile(value) {
            const source = String(value === null || value === undefined ? "" : value);
            if (source.startsWith("/")) {
                const closingSlash = source.lastIndexOf("/");
                if (closingSlash > 0) {
                    const pattern = source.slice(1, closingSlash);
                    const flags = source.slice(closingSlash + 1);
                    if (/^[a-z]*$/i.test(flags)) {
                        try { return new RegExp(pattern, flags); } catch (_error) { return new RegExp(source); }
                    }
                }
            }
            return new RegExp(source);
        }

        function regexValidationError(value) {
            if (String(value || "").trim() === "") return (globalThis.__dshTavernT?.("regexLibrary.dfb43b8a") ?? "查找正则不能为空");
            try { regexCompile(value); return ""; }
            catch (error) { return (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.36ac29bf", { p0: String(error && error.message || error) }) : ("正则无效：" + String(error && error.message || error))); }
        }

        function regexEntryScript(entry) {
            return {
                id: entry.id,
                name: entry.name,
                findRegex: entry.findRegex,
                replaceString: entry.replaceString,
                trimStrings: Array.isArray(entry.trimStrings) ? entry.trimStrings.slice() : [],
                placement: Array.isArray(entry.placement) ? entry.placement.slice() : [],
                markdownOnly: entry.markdownOnly === true,
                promptOnly: entry.promptOnly === true,
                runOnEdit: entry.runOnEdit === true,
                substituteRegex: entry.substituteRegex === undefined ? null : entry.substituteRegex,
                minDepth: entry.minDepth === undefined ? null : entry.minDepth,
                maxDepth: entry.maxDepth === undefined ? null : entry.maxDepth,
                enabled: entry.enabled !== false
            };
        }

        function regexDraftFromEntry(entry) {
            return {
                key: entry.key,
                id: entry.id,
                name: entry.name || "",
                findRegex: entry.findRegex || "",
                replaceString: entry.replaceString || "",
                placement: Array.isArray(entry.placement) ? entry.placement.slice() : [],
                markdownOnly: entry.markdownOnly === true,
                promptOnly: entry.promptOnly === true,
                runOnEdit: entry.runOnEdit === true,
                substituteRegex: entry.substituteRegex === undefined ? null : entry.substituteRegex,
                trimText: (Array.isArray(entry.trimStrings) ? entry.trimStrings : []).join(", "),
                minText: entry.minDepth === null || entry.minDepth === undefined ? "" : String(entry.minDepth),
                maxText: entry.maxDepth === null || entry.maxDepth === undefined ? "" : String(entry.maxDepth),
                enabled: entry.enabled !== false
            };
        }

        function regexNewDraft() {
            return {
                key: "__new__", id: "", name: "", findRegex: "", replaceString: "",
                placement: [2], markdownOnly: false, promptOnly: false, runOnEdit: false, substituteRegex: 0,
                trimText: "", minText: "", maxText: "", enabled: true
            };
        }

        function regexNumberOrNull(value) {
            if (value === null || value === undefined || value === "") return null;
            const number = Number(value);
            return Number.isFinite(number) && number >= 0 ? number : null;
        }

        function regexDraftScript(draft) {
            return {
                id: draft.id,
                name: String(draft.name || "").trim() || (globalThis.__dshTavernT?.("common.0058b935") ?? "未命名正则"),
                findRegex: draft.findRegex,
                replaceString: draft.replaceString,
                trimStrings: String(draft.trimText || "").split(",").map(function (part) { return part.trim(); }).filter(Boolean),
                placement: (draft.placement || []).map(Number).filter(function (id) { return REGEX_PLACEMENTS.some(function (item) { return item.id === id; }); }),
                markdownOnly: draft.markdownOnly === true,
                promptOnly: draft.promptOnly === true,
                runOnEdit: draft.runOnEdit === true,
                substituteRegex: draft.substituteRegex === undefined ? null : draft.substituteRegex,
                minDepth: regexNumberOrNull(draft.minText),
                maxDepth: regexNumberOrNull(draft.maxText),
                enabled: draft.enabled !== false
            };
        }

        function regexDraftSignature(draft) {
            return JSON.stringify([
                String(draft.name || ""), String(draft.findRegex || ""), String(draft.replaceString || ""),
                (draft.placement || []).map(Number).sort(function (left, right) { return left - right; }),
                draft.markdownOnly === true, draft.promptOnly === true, draft.runOnEdit === true,
                String(draft.trimText || ""), String(draft.minText || ""), String(draft.maxText || "")
            ]);
        }

        function regexPlacementText(entry) {
            const values = (entry.placement || []).map(Number);
            const labels = REGEX_PLACEMENTS.filter(function (item) { return values.includes(item.id); }).map(function (item) { return item.label; });
            return labels.length ? labels.join(" / ") : (globalThis.__dshTavernT?.("regexLibrary.a43a38fd") ?? "未选作用位置");
        }

        function regexLayerText(entry) {
            if (entry.markdownOnly === true && entry.promptOnly === true) return (globalThis.__dshTavernT?.("regexLibrary.064ece90") ?? "显示 + 上下文");
            if (entry.markdownOnly === true) return (globalThis.__dshTavernT?.("regexLibrary.c223013e") ?? "仅显示层");
            if (entry.promptOnly === true) return (globalThis.__dshTavernT?.("regexLibrary.bbc1d0f2") ?? "仅上下文层");
            return (globalThis.__dshTavernT?.("regexLibrary.acbb966b") ?? "永久替换");
        }

        function regexSourceLabel(source) {
            return source === "preset" ? (globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设") : source === "card" ? (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡") : (globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局");
        }

        function regexPreviewOptions(state, script) {
            const placement = state.placement ?? (script?.placement.includes(2) ? 2 : script?.placement[0] ?? 2);
            const context = placement === 5 || (placement !== 6 && script?.promptOnly && !script.markdownOnly);
            return {
                placement,
                depth: state.depth ?? script?.minDepth ?? 0,
                isMarkdown: state.isMarkdown ?? !context,
                isEdit: false,
                ...(state.charName ? { charName: state.charName } : {}),
                ...(state.userName ? { userName: state.userName } : {})
            };
        }

        function RegexLibraryTab(props) {
            const h = React.createElement;
            const sessionId = props.scope?.sessionId;
            const askConfirm = useTavernConfirm(sessionId);
            const [data, setData] = React.useState(null);
            const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("common.195e738d") ?? "正则库"));
            const [notice, setNotice] = React.useState("");
            const [busy, setBusy] = React.useState(false);
            const [query, setQuery] = React.useState("");
            const [filter, setFilter] = React.useState("all");
            const [stateFilter, setStateFilter] = React.useState("all");
            const [selected, setSelected] = React.useState(function () { return new Set(); });
            const [openKeys, setOpenKeys] = React.useState(function () { return new Set(); });
            const [drafts, setDrafts] = React.useState({});
            const [newDraft, setNewDraft] = React.useState(null);
            const [formError, setFormError] = React.useState("");
            const [tests, setTests] = React.useState({});
            const [chainOpen, setChainOpen] = React.useState(false);
            const [chainTest, setChainTest] = React.useState({});
            const [chainResult, setChainResult] = React.useState(null);
            const importInput = React.useRef(null);

            const load = React.useCallback(async function () {
                setError("");
                try {
                    const result = await rpc("getRegexManager", {}, sessionId);
                    setData(result);
                    setTests({});
                    setChainResult(null);
                    if (result.migrated > 0) setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.2492faaf", { p0: result.migrated }) : ("已将 " + result.migrated + " 条旧正则迁入全局，默认停用。")));
                    else if (result.warning) setNotice(result.warning);
                } catch (err) { setError(String(err && err.message || err)); }
            }, [sessionId]);
            useVisibleDataRefresh(props.visible, function (event) {
                return tavernDataChangeAffects(event, ["regex-library", "sessions", "cards", "presets"], "regex-library");
            }, load, sessionId);
            React.useEffect(function () {
                setOpenKeys(new Set());
                setDrafts({});
                setNewDraft(null);
                setTests({});
                setChainTest({});
                setChainResult(null);
                setStateFilter("all");
                setSelected(new Set());
                setFormError("");
            }, [sessionId]);
            // A batch selection only applies to the view it was made in; changing
            // source, state or search clears it instead of acting on hidden rows.
            React.useEffect(function () { setSelected(new Set()); }, [query, filter, stateFilter]);

            async function writeGlobal(scripts, success) {
                if (!data) return null;
                setBusy(true); setError("");
                try {
                    const result = await rpc("writeGlobalRegexes", { revision: data.revision, scripts: scripts }, sessionId);
                    setData(function (current) { return current ? { ...current, global: result.global, revision: result.revision } : current; });
                    setChainResult(null);
                    notifyTavernDataChanged(["regex-library", "sessions"], "regex-library");
                    if (success) setNotice(success);
                    return result;
                } catch (err) { setError(String(err && err.message || err)); return null; }
                finally { setBusy(false); }
            }

            async function saveDraft(entry) {
                const draft = entry ? drafts[entry.key] : newDraft;
                if (!draft) return;
                const message = regexValidationError(draft.findRegex);
                if (message) { setFormError(message); return; }
                setFormError("");
                const script = regexDraftScript(draft);
                const scripts = (data?.global || []).map(regexEntryScript);
                if (entry) {
                    const index = scripts.findIndex(function (item) { return item.id === entry.id; });
                    if (index === -1) { setError((globalThis.__dshTavernT?.("regexLibrary.95c1813c") ?? "这条正则已不存在，请刷新后重试")); return; }
                    scripts[index] = { ...scripts[index], ...script, id: entry.id };
                } else {
                    delete script.id;
                    scripts.push(script);
                }
                const result = await writeGlobal(scripts, entry ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.dcd35766", { p0: script.name }) : ("已保存「" + script.name + "」。")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.611e9768", { p0: script.name }) : ("已新建「" + script.name + "」。")));
                if (!result) return;
                if (entry) {
                    setDrafts(function (current) { const next = { ...current }; delete next[entry.key]; return next; });
                    setOpenKeys(function (current) { const next = new Set(current); next.delete(entry.key); return next; });
                } else {
                    setNewDraft(null);
                    setStateFilter("all");
                    const added = result.global[result.global.length - 1];
                    if (added) {
                        setOpenKeys(function (current) { return new Set(current).add(added.key); });
                        setDrafts(function (current) { return { ...current, [added.key]: regexDraftFromEntry(added) }; });
                    }
                }
            }

            async function removeEntry(entry) {
                if (!await askConfirm((globalThis.__dshTavernT?.("regexLibrary.a3aac752") ?? "删除后所有存档都不再应用这条规则。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.10196822", { p0: entry.name }) : ("删除全局正则「" + entry.name + "」？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "regex" })) return;
                const result = await writeGlobal((data?.global || []).filter(function (item) { return item.key !== entry.key; }).map(regexEntryScript), (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.d39e6f2a", { p0: entry.name }) : ("已删除「" + entry.name + "」。")));
                if (!result) return;
                setDrafts(function (current) { const next = { ...current }; delete next[entry.key]; return next; });
                setOpenKeys(function (current) { const next = new Set(current); next.delete(entry.key); return next; });
                setSelected(function (current) { const next = new Set(current); next.delete(selectionId("global", entry.key)); return next; });
            }

            async function duplicateEntry(entry) {
                const script = { ...regexEntryScript(entry), name: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.dff07ba5", { p0: entry.name }) : (entry.name + " 副本")), enabled: false };
                delete script.id;
                const result = await writeGlobal([...(data?.global || []).map(regexEntryScript), script], (globalThis.__dshTavernT?.("regexLibrary.9d18ba95") ?? "已复制一条全局正则（默认停用）。"));
                if (!result) return;
                setStateFilter("all");
                const added = result.global[result.global.length - 1];
                if (added) setOpenKeys(function (current) { return new Set(current).add(added.key); });
            }

            async function moveEntry(entry, delta) {
                const scripts = (data?.global || []).map(regexEntryScript);
                const index = (data?.global || []).findIndex(function (item) { return item.key === entry.key; });
                const target = index + delta;
                if (index < 0 || target < 0 || target >= scripts.length) return;
                const moved = scripts.splice(index, 1)[0];
                scripts.splice(target, 0, moved);
                await writeGlobal(scripts);
            }

            async function toggleGlobal(entry) {
                const scripts = (data?.global || []).map(function (item) {
                    return item.key === entry.key ? { ...regexEntryScript(item), enabled: !item.enabled } : regexEntryScript(item);
                });
                const result = await writeGlobal(scripts);
                if (result) {
                    setDrafts(function (current) {
                        if (!current[entry.key]) return current;
                        return { ...current, [entry.key]: { ...current[entry.key], enabled: !entry.enabled } };
                    });
                }
            }

            function applyOverrides(source, overrides) {
                const map = overrides && overrides[source] && typeof overrides[source] === "object" ? overrides[source] : {};
                setData(function (current) {
                    if (!current) return current;
                    const group = current[source];
                    if (!group) return { ...current, overrides };
                    const scripts = group.scripts.map(function (entry) {
                        const has = Object.prototype.hasOwnProperty.call(map, entry.key);
                        return { ...entry, overridden: has, enabled: has ? map[entry.key] === true : entry.sourceEnabled };
                    });
                    return { ...current, overrides, [source]: { ...group, scripts } };
                });
            }

            async function setOverride(source, entry, enabled) {
                setBusy(true); setError("");
                try {
                    const result = await rpc("setRegexOverride", { source: source, key: entry.key, enabled: enabled }, sessionId);
                    applyOverrides(source, result.overrides);
                    setChainResult(null);
                    notifyTavernDataChanged(["regex-library", "sessions"], "regex-library");
                    setNotice(enabled === null ? (globalThis.__dshTavernT?.("regexLibrary.e7e4b141") ?? "已恢复跟随来源设置。") : enabled ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.2b328e46", { p0: entry.name }) : ("已在本局启用「" + entry.name + "」。")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.ba32f0ee", { p0: entry.name }) : ("已在本局停用「" + entry.name + "」。")));
                } catch (err) { setError(String(err && err.message || err)); }
                finally { setBusy(false); }
            }

            async function copyToGlobal(entry) {
                const script = { ...regexEntryScript(entry), name: (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.df656df3", { p0: entry.name }) : (entry.name + "（全局副本）")), enabled: false };
                delete script.id;
                const result = await writeGlobal([...(data?.global || []).map(regexEntryScript), script], (globalThis.__dshTavernT?.("regexLibrary.3039b5d1") ?? "已复制到全局正则（默认停用）。"));
                if (!result) return;
                setStateFilter("all");
                const added = result.global[result.global.length - 1];
                if (added) setOpenKeys(function (current) { return new Set(current).add(added.key); });
            }

            function exportScript(entry) {
                const script = regexEntryScript(entry);
                return {
                    id: script.id, scriptName: script.name, findRegex: script.findRegex, replaceString: script.replaceString,
                    trimStrings: script.trimStrings, placement: script.placement, disabled: script.enabled === false,
                    markdownOnly: script.markdownOnly, promptOnly: script.promptOnly, runOnEdit: script.runOnEdit,
                    substituteRegex: script.substituteRegex === null || script.substituteRegex === undefined ? 0 : script.substituteRegex,
                    minDepth: script.minDepth === null ? undefined : script.minDepth,
                    maxDepth: script.maxDepth === null ? undefined : script.maxDepth
                };
            }

            function exportAll() {
                const payload = (data?.global || []).map(exportScript);
                downloadTavernBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }), "tavern-regex.json");
                setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.60956575", { p0: payload.length }) : ("已导出 " + payload.length + " 条全局正则。")));
            }

            function bulkExport() {
                if (selectedEntries.length === 0) return;
                const payload = selectedEntries.map(function (item) { return exportScript(item.entry); });
                downloadTavernBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" }), "tavern-regex-selected.json");
                setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.bf41b2c4", { p0: payload.length }) : ("已导出 " + payload.length + " 条正则。")));
            }

            async function bulkSetEnabled(enabled) {
                if (selectedEntries.length === 0) return;
                setBusy(true); setError("");
                try {
                    const globals = selectedEntries.filter(function (item) { return item.source === "global"; });
                    const others = selectedEntries.filter(function (item) { return item.source !== "global"; });
                    if (globals.length > 0) {
                        const keys = new Set(globals.map(function (item) { return item.entry.key; }));
                        const scripts = (data?.global || []).map(function (script) {
                            const value = regexEntryScript(script);
                            return keys.has(script.key) ? { ...value, enabled: enabled } : value;
                        });
                        const result = await rpc("writeGlobalRegexes", { revision: data.revision, scripts: scripts }, sessionId);
                        setData(function (current) { return current ? { ...current, global: result.global, revision: result.revision } : current; });
                    }
                    if (others.length > 0) {
                        const changes = others.map(function (item) { return { source: item.source, key: item.entry.key, enabled: enabled }; });
                        const result = await rpc("setRegexOverrides", { changes: changes }, sessionId);
                        applyOverrides("preset", result.overrides);
                        applyOverrides("card", result.overrides);
                    }
                    setSelected(new Set());
                    setChainResult(null);
                    notifyTavernDataChanged(["regex-library", "sessions"], "regex-library");
                    setNotice((enabled ? (globalThis.__dshTavernT?.("common.d2b99812") ?? "已启用 ") : (globalThis.__dshTavernT?.("common.3a128658") ?? "已停用 ")) + selectedEntries.length + (globalThis.__dshTavernT?.("regexLibrary.2d66c000") ?? " 条正则。"));
                } catch (err) { setError(String(err && err.message || err)); }
                finally { setBusy(false); }
            }

            async function bulkDelete() {
                const globals = selectedEntries.filter(function (item) { return item.source === "global"; });
                if (globals.length === 0) {
                    setNotice((globalThis.__dshTavernT?.("regexLibrary.76206977") ?? "预设和人物卡的正则来自来源文件，不能在这里删除。"));
                    return;
                }
                const keys = new Set(globals.map(function (item) { return item.entry.key; }));
                const skipped = selectedEntries.length - globals.length;
                const scripts = (data?.global || []).filter(function (script) { return !keys.has(script.key); }).map(regexEntryScript);
                const result = await writeGlobal(scripts, (globalThis.__dshTavernT?.("common.782de216") ?? "已删除 ") + globals.length + (globalThis.__dshTavernT?.("regexLibrary.4f9debe6") ?? " 条全局正则。") + (skipped > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.3654b9e7", { p0: skipped }) : (" 跳过 " + skipped + " 条预设/人物卡规则。")) : ""));
                if (result) setSelected(new Set());
            }

            async function importFiles(files) {
                if (!files.length) return;
                setBusy(true); setError(""); setNotice("");
                let count = 0;
                let revision = data?.revision || "";
                try {
                    for (const file of files) {
                        const parsed = await parseTextResourceFile(file);
                        const result = await rpc("importRegexes", { text: parsed.text, fileName: parsed.name.replace(/\.json$/i, ""), revision: revision }, sessionId);
                        count += result.imported;
                        revision = result.revision;
                        setData(function (current) { return current ? { ...current, global: result.global, revision: result.revision } : current; });
                    }
                    setChainResult(null);
                    setStateFilter("all");
                    notifyTavernDataChanged(["regex-library", "sessions"], "regex-library");
                    setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.bd1da072", { p0: count }) : ("已导入 " + count + " 条正则到全局。")));
                } catch (err) { setError((count ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.6de99fd4", { p0: count }) : ("已导入 " + count + " 条，其余失败：")) : "") + String(err && err.message || err)); }
                finally { setBusy(false); }
            }

            function toggleOpen(entry) {
                const open = !openKeys.has(entry.key);
                setOpenKeys(function (current) {
                    const next = new Set(current);
                    if (next.has(entry.key)) next.delete(entry.key); else next.add(entry.key);
                    return next;
                });
                if (open && !drafts[entry.key]) {
                    setDrafts(function (current) {
                        return current[entry.key] ? current : { ...current, [entry.key]: regexDraftFromEntry(entry) };
                    });
                }
                setFormError("");
            }

            function patchDraft(entry, patch) {
                const key = entry ? entry.key : "__new__";
                patchTest(selectionId("global", key), {});
                if (entry) {
                    setDrafts(function (current) {
                        const draft = current[key] || regexDraftFromEntry(entry);
                        return { ...current, [key]: { ...draft, ...patch } };
                    });
                } else {
                    setNewDraft(function (current) { return { ...(current || regexNewDraft()), ...patch }; });
                }
                setFormError("");
            }

            function startNew() {
                setNewDraft(regexNewDraft());
                setTests(function (current) { const next = { ...current }; delete next[selectionId("global", "__new__")]; return next; });
                setFormError("");
                setFilter("all");
                setStateFilter("all");
                setQuery("");
            }

            function patchTest(key, patch) {
                setTests(function (current) {
                    return { ...current, [key]: { ...current[key], ...patch, result: null } };
                });
            }

            async function runPreview(scripts, state, options, done) {
                setBusy(true); setError("");
                try {
                    const result = await rpc("previewRegexScripts", { text: state.input ?? REGEX_SAMPLE, scripts, ...options }, sessionId);
                    done(result);
                } catch (err) { setError(String(err && err.message || err)); }
                finally { setBusy(false); }
            }

            function enabledScripts() {
                const list = []
                    .concat((data?.global || []).filter(function (entry) { return entry.enabled; }).map(function (entry) { return { source: "global", entry: entry }; }))
                    .concat((data?.preset?.scripts || []).filter(function (entry) { return entry.enabled; }).map(function (entry) { return { source: "preset", entry: entry }; }))
                    .concat((data?.card?.scripts || []).filter(function (entry) { return entry.enabled; }).map(function (entry) { return { source: "card", entry: entry }; }));
                return list.filter(function (item) { return !item.entry.invalid; });
            }

            const matches = React.useCallback(function (entry) {
                if (stateFilter === "enabled" && entry.enabled !== true) return false;
                if (stateFilter === "disabled" && entry.enabled !== false) return false;
                const needle = query.trim().toLocaleLowerCase();
                if (needle === "") return true;
                return [entry.name, entry.findRegex, entry.replaceString].join(" ").toLocaleLowerCase().includes(needle);
            }, [query, stateFilter]);

            const counts = {
                all: (data?.global?.length || 0) + (data?.preset?.scripts?.length || 0) + (data?.card?.scripts?.length || 0),
                global: data?.global?.length || 0,
                preset: data?.preset?.scripts?.length || 0,
                card: data?.card?.scripts?.length || 0
            };
            const enabledCount = [].concat(data?.global || [], data?.preset?.scripts || [], data?.card?.scripts || []).filter(function (entry) { return entry.enabled; }).length;
            const playMode = data?.mode === "story" || data?.mode === "script";
            const stateEntries = filter === "global" ? (data?.global || [])
                : filter === "preset" ? (data?.preset?.scripts || [])
                    : filter === "card" ? (data?.card?.scripts || [])
                        : [].concat(data?.global || [], data?.preset?.scripts || [], data?.card?.scripts || []);
            const stateCounts = {
                all: stateEntries.length,
                enabled: stateEntries.filter(function (entry) { return entry.enabled; }).length,
                disabled: stateEntries.filter(function (entry) { return !entry.enabled; }).length
            };
            const allEntries = [];
            if (data) {
                (data.global || []).forEach(function (entry) { allEntries.push({ source: "global", entry: entry }); });
                (data.preset?.scripts || []).forEach(function (entry) { allEntries.push({ source: "preset", entry: entry }); });
                (data.card?.scripts || []).forEach(function (entry) { allEntries.push({ source: "card", entry: entry }); });
            }
            const selectedEntries = allEntries.filter(function (item) { return selected.has(item.source + ":" + item.entry.key); });
            const selectedCount = selectedEntries.length;
            const visibleEntries = allEntries.filter(function (item) { return filter === "all" || item.source === filter; }).filter(function (item) { return matches(item.entry); });

            function selectionId(source, key) { return source + ":" + key; }
            function isSelected(source, key) { return selected.has(selectionId(source, key)); }
            function toggleSelected(source, key) {
                setSelected(function (current) {
                    const next = new Set(current);
                    const id = selectionId(source, key);
                    if (next.has(id)) next.delete(id); else next.add(id);
                    return next;
                });
            }
            function selectAllVisible() {
                setSelected(new Set(visibleEntries.map(function (item) { return selectionId(item.source, item.entry.key); })));
            }
            function clearSelected() { setSelected(new Set()); }

            return h(tavernModernUi.workbenches.RegexLibrary.RegexLibraryTabUi, {
                data, error, notice, busy, query, filter, stateFilter, selectedCount, visibleEntries,
                openKeys, drafts, newDraft, formError, tests, chainOpen, chainTest, chainResult,
                importInput, counts, stateCounts, enabledCount, playMode,
                setQuery, setFilter, setStateFilter, setDrafts, setOpenKeys, setNewDraft, setFormError,
                setTests, setChainOpen, setChainTest, setChainResult,
                load, importFiles, exportAll, bulkExport, bulkSetEnabled, bulkDelete,
                selectAllVisible, clearSelected, isSelected, toggleSelected, toggleOpen, patchDraft,
                startNew, patchTest, runPreview, enabledScripts, matches, writeGlobal, saveDraft,
                removeEntry, duplicateEntry, moveEntry, toggleGlobal, setOverride, copyToGlobal,
                regexEntryScript, regexDraftFromEntry, regexDraftScript, regexDraftSignature,
                regexPlacementText, regexLayerText, regexSourceLabel, regexPreviewOptions,
                REGEX_PLACEMENTS, REGEX_SAMPLE
            });
        }
