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

            // Keep the existing state and RPC flow shared with the fallback view.
            const ModernRegexLibrary = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.RegexLibrary?.RegexLibraryTabUi;
            if (ModernRegexLibrary) return h(ModernRegexLibrary, {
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

            function switchButton(source, entry) {
                return h("button", {
                    type: "button", role: "switch", disabled: busy,
                    className: "dsh-tavern-rx-switch",
                    "aria-checked": entry.enabled ? "true" : "false",
                    "aria-label": entry.name + (entry.enabled ? (globalThis.__dshTavernT?.("regexLibrary.ad4fb17e") ?? " 已启用") : (globalThis.__dshTavernT?.("regexLibrary.afda8867") ?? " 已停用")),
                    onKeyDown: function (event) { event.stopPropagation(); },
                    onClick: function (event) {
                        event.preventDefault(); event.stopPropagation();
                        if (source === "global") void toggleGlobal(entry);
                        else void setOverride(source, entry, !entry.enabled);
                    }
                });
            }

            function tagsFor(source, entry, draft) {
                const sourceEntry = draft || entry;
                const tags = [
                    h("span", { key: "placement", className: "dsh-tavern-rx-tag" }, regexPlacementText(sourceEntry)),
                    h("span", { key: "layer", className: "dsh-tavern-rx-tag layer" }, regexLayerText(sourceEntry))
                ];
                if (sourceEntry.runOnEdit) tags.push(h("span", { key: "edit", className: "dsh-tavern-rx-tag" }, (globalThis.__dshTavernT?.("common.25ecd07a") ?? "编辑时运行")));
                const minDepth = draft ? draft.minText : sourceEntry.minDepth;
                const maxDepth = draft ? draft.maxText : sourceEntry.maxDepth;
                const hasMin = minDepth !== null && minDepth !== undefined && String(minDepth).trim() !== "";
                const hasMax = maxDepth !== null && maxDepth !== undefined && String(maxDepth).trim() !== "";
                if (hasMin || hasMax) {
                    tags.push(h("span", { key: "depth", className: "dsh-tavern-rx-tag" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.53735258", { p0: hasMin ? String(minDepth) : "0", p1: hasMax ? String(maxDepth) : "∞" }) : ("深度 " + (hasMin ? String(minDepth) : "0") + "–" + (hasMax ? String(maxDepth) : "∞")))));
                }
                if (source !== "global" && entry.overridden) tags.push(h("span", { key: "override", className: "dsh-tavern-rx-tag override" }, (globalThis.__dshTavernT?.("regexLibrary.27b34c12") ?? "本局覆盖")));
                if (source !== "global" && entry.sourceEnabled !== entry.enabled && !entry.overridden) tags.push(h("span", { key: "off", className: "dsh-tavern-rx-tag off" }, (globalThis.__dshTavernT?.("regexLibrary.9c4ae53c") ?? "来源已停用")));
                if (source === "global" && draft && regexDraftSignature(draft) !== regexDraftSignature(regexDraftFromEntry(entry))) tags.push(h("span", { key: "dirty", className: "dsh-tavern-rx-tag dirty" }, (globalThis.__dshTavernT?.("regexLibrary.4123f1fa") ?? "未保存")));
                return tags;
            }

            function row(source, entry) {
                const open = openKeys.has(entry.key);
                const checked = isSelected(source, entry.key);
                const draft = source === "global" ? drafts[entry.key] : null;
                const current = draft || entry;
                return h("article", {
                    key: source + ":" + entry.key,
                    className: "dsh-tavern-rx-row" + (open ? " is-open" : "") + (current.enabled ? "" : " is-disabled") + (checked ? " is-selected" : "") + " src-" + source
                },
                    h("div", {
                        className: "dsh-tavern-rx-row-head", role: "button", tabIndex: 0,
                        "aria-expanded": open ? "true" : "false",
                        onClick: function () { toggleOpen(entry); },
                        onKeyDown: function (event) {
                            if (event.key !== "Enter" && event.key !== " ") return;
                            event.preventDefault(); toggleOpen(entry);
                        }
                    },
                        h("label", {
                            className: "dsh-tavern-rx-select", "data-stop": "",
                            onClick: function (event) { event.stopPropagation(); },
                            onKeyDown: function (event) { event.stopPropagation(); }
                        }, h(Switch, {
                            bare: true, checked: checked, disabled: busy,
                            label: (globalThis.__dshTavernT?.("regexLibrary.63b2603c") ?? "选择 ") + (entry.name || (globalThis.__dshTavernT?.("common.0058b935") ?? "未命名正则")),
                            onChange: function () { toggleSelected(source, entry.key); }
                        })),
                        h("div", { className: "dsh-tavern-rx-row-main" },
                            h("div", { className: "dsh-tavern-rx-row-title" }, h("b", null, current.name || (globalThis.__dshTavernT?.("common.0058b935") ?? "未命名正则"))),
                            h("div", { className: "dsh-tavern-rx-row-preview" },
                                h("code", null, current.findRegex || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")), " → ", h("code", null, current.replaceString || (globalThis.__dshTavernT?.("regexLibrary.de7b5462") ?? "（删除匹配）"))),
                            h("div", { className: "dsh-tavern-rx-tags" }, tagsFor(source, entry, draft))
                        ),
                        switchButton(source, entry),
                        h("span", { className: "dsh-tavern-rx-caret", "aria-hidden": "true" })
                    ),
                    open ? (source === "global" ? globalEditor(entry, draft) : sourceEditor(source, entry)) : null
                );
            }

            function field(label, control, hint) {
                return h("div", { className: "dsh-tavern-rx-field" },
                    h("span", { className: "dsh-tavern-rx-label" }, label),
                    control,
                    hint ? h("span", { className: "dsh-tavern-rx-hint" }, hint) : null
                );
            }

            function placementChips(draft, entry) {
                return h("div", { className: "dsh-tavern-rx-chips" }, REGEX_PLACEMENTS.map(function (item) {
                    const checked = (draft.placement || []).map(Number).includes(item.id);
                    return h("label", { key: item.id, className: "dsh-tavern-rx-chip" + (checked ? " is-on" : "") },
                        h(Switch, {
                            bare: true, label: item.label, checked: checked, disabled: busy,
                            onChange: function (on) {
                                const values = (draft.placement || []).map(Number).filter(function (id) { return id !== item.id; });
                                if (on) values.push(item.id);
                                values.sort(function (left, right) { return left - right; });
                                patchDraft(entry, { placement: values });
                            }
                        }),
                        item.label);
                }));
            }

            function layerBox(draft, entry) {
                return h("div", { className: "dsh-tavern-rx-layers" },
                    h("label", { className: "dsh-tavern-rx-check" },
                        h(Switch, { bare: true, label: (globalThis.__dshTavernT?.("regexLibrary.c223013e") ?? "仅显示层"), checked: draft.markdownOnly === true, disabled: busy, onChange: function (on) { patchDraft(entry, { markdownOnly: on }); } }),
                        h("span", null, h("b", null, (globalThis.__dshTavernT?.("regexLibrary.c223013e") ?? "仅显示层")), (globalThis.__dshTavernT?.("regexLibrary.40720b14") ?? " 只改玩家看到的正文"))),
                    h("label", { className: "dsh-tavern-rx-check" },
                        h(Switch, { bare: true, label: (globalThis.__dshTavernT?.("regexLibrary.bbc1d0f2") ?? "仅上下文层"), checked: draft.promptOnly === true, disabled: busy, onChange: function (on) { patchDraft(entry, { promptOnly: on }); } }),
                        h("span", null, h("b", null, (globalThis.__dshTavernT?.("regexLibrary.bbc1d0f2") ?? "仅上下文层")), (globalThis.__dshTavernT?.("regexLibrary.15ed137a") ?? " 只改发给模型的历史"))),
                    h("p", { className: "dsh-tavern-rx-hint" }, (globalThis.__dshTavernT?.("regexLibrary.d5365270") ?? "两个都不勾＝永久替换（显示和上下文都改）；两个都勾＝两层分别替换，原始输出仍留档。"))
                );
            }

            function previewControls(state, options, patch) {
                const identity = data?.previewIdentity || {};
                const empty = globalThis.__dshTavernT?.("common.55a04b58") ?? "未设置";
                return h(React.Fragment, null,
                    h("div", { className: "dsh-tavern-rx-grid" },
                        h(InlineField, { kind: "menu", label: globalThis.__dshTavernT?.("regexLibrary.previewPlacement") ?? "试运行位置",
                            options: REGEX_PLACEMENTS.map(item => ({ value: item.id, label: item.label })), value: options.placement, disabled: busy,
                            onCommit: placement => patch({ placement, isMarkdown: undefined }) }),
                        h(InlineField, { kind: "number", label: globalThis.__dshTavernT?.("regexLibrary.previewDepth") ?? "试运行深度",
                            integer: true, min: 0, value: options.depth, disabled: busy, onCommit: depth => patch({ depth }) }),
                        h(InlineField, { kind: "menu", label: globalThis.__dshTavernT?.("regexLibrary.5bfbe824") ?? "作用层",
                            options: [{ value: "display", label: globalThis.__dshTavernT?.("regexLibrary.f33b7f1f") ?? "显示层" }, { value: "context", label: globalThis.__dshTavernT?.("regexLibrary.1a044a3f") ?? "上下文层" }],
                            value: options.isMarkdown ? "display" : "context", disabled: busy, onCommit: value => patch({ isMarkdown: value === "display" }) })),
                    h("div", { className: "dsh-tavern-rx-grid" },
                        h(InlineField, { kind: "text", label: globalThis.__dshTavernT?.("regexLibrary.previewChar") ?? "角色名", value: state.charName || "", placeholder: identity.charName || empty, disabled: busy, onCommit: charName => patch({ charName }) }),
                        h(InlineField, { kind: "text", label: globalThis.__dshTavernT?.("regexLibrary.previewUser") ?? "玩家名", value: state.userName || "", placeholder: identity.userName || empty, disabled: busy, onCommit: userName => patch({ userName }) })),
                    h("span", { className: "dsh-tavern-rx-hint" }, globalThis.__dshTavernT?.("regexLibrary.previewHint") ?? "名字留空时使用本局设定。临时输入仅用于试运行，不会保存。"));
            }

            function previewDiagnostics(result) {
                if (!result) return null;
                const labels = {
                    disabled: globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用",
                    placement: globalThis.__dshTavernT?.("regexLibrary.skipPosition") ?? "位置不符",
                    layer: globalThis.__dshTavernT?.("regexLibrary.skipLayer") ?? "作用层不符",
                    depth: globalThis.__dshTavernT?.("regexLibrary.skipDepth") ?? "深度不符",
                    identity: globalThis.__dshTavernT?.("regexLibrary.skipIdentity") ?? "请补充规则所需的角色名或玩家名",
                    edit: globalThis.__dshTavernT?.("regexLibrary.skipEdit") ?? "未开启编辑时执行",
                    empty: globalThis.__dshTavernT?.("regexLibrary.dfb43b8a") ?? "查找正则不能为空"
                };
                const reasons = Object.entries(result.skipped || {}).map(([reason, count]) => labels[reason] + " × " + count);
                return reasons.length ? h("span", { className: "dsh-tavern-rx-hint", role: "status" },
                    (globalThis.__dshTavernT?.("regexLibrary.skipped") ?? "已跳过：") + reasons.join(" · ")) : null;
            }

            function testPanel(source, entry, draft) {
                const key = selectionId(source, entry ? entry.key : "__new__");
                const state = tests[key] || {};
                const script = draft ? regexDraftScript(draft) : regexEntryScript(entry);
                const options = regexPreviewOptions(state, script);
                const result = state.result;
                return h("details", { className: "dsh-tavern-rx-test" },
                    h("summary", null, (globalThis.__dshTavernT?.("regexLibrary.2d0d3fe9") ?? "试运行"), h("span", { className: "dsh-tavern-rx-hint" }, (globalThis.__dshTavernT?.("regexLibrary.7eb8b781") ?? "只跑当前这一条，按") + (!options.isMarkdown ? (globalThis.__dshTavernT?.("regexLibrary.1a044a3f") ?? "上下文层") : (globalThis.__dshTavernT?.("regexLibrary.f33b7f1f") ?? "显示层")))),
                    h("div", { className: "dsh-tavern-rx-test-body" },
                        previewControls(state, options, patch => patchTest(key, patch)),
                        h(TextArea, {
                            className: "dsh-tavern-rx-code", rows: 4, value: state.input ?? REGEX_SAMPLE, spellCheck: false, disabled: busy, label: (globalThis.__dshTavernT?.("regexLibrary.54dcc3b7") ?? "试运行文本"),
                            onChange: input => patchTest(key, { input })
                        }),
                        h("div", { className: "dsh-tavern-rx-test-actions" },
                            h("button", {
                                className: "dsh-tavern-btn", type: "button", disabled: busy,
                                onClick: () => runPreview([script], state, options, result => setTests(current => ({ ...current, [key]: { ...state, result } })))
                            }, (globalThis.__dshTavernT?.("common.0c3acd44") ?? "运行")),
                            result ? h("span", { className: "dsh-tavern-rx-test-meta" }, (result.applied && result.applied.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.87307ee4", { p0: result.applied.reduce(function (total, item) { return total + item.matches; }, 0) }) : ("匹配 " + result.applied.reduce(function (total, item) { return total + item.matches; }, 0) + " 处")) : (globalThis.__dshTavernT?.("regexLibrary.50a8c24a") ?? "没有命中")) + (result.warnings && result.warnings.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.0930c9be", { p0: result.warnings.length }) : (" · " + result.warnings.length + " 个警告")) : "")) : null
                        ),
                        previewDiagnostics(result),
                        result ? h("pre", { className: "dsh-tavern-rx-test-out" }, result.text || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")) : null,
                        result && result.warnings && result.warnings.length ? h("p", { className: "dsh-tavern-rx-error" }, result.warnings.join("\n")) : null
                    )
                );
            }

            function editorActions(entry, draft, extra) {
                const dirty = entry ? regexDraftSignature(draft) !== regexDraftSignature(regexDraftFromEntry(entry)) : true;
                return h("div", { className: "dsh-tavern-rx-actions" },
                    entry ? h("button", { className: "dsh-tavern-btn danger dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { void removeEntry(entry); } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")) : null,
                    entry ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { void duplicateEntry(entry); } }, (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制")) : null,
                    entry ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy || (data?.global || []).filter(function (item) { return item.key === entry.key; })[0] === (data?.global || [])[0], onClick: function () { void moveEntry(entry, -1); } }, (globalThis.__dshTavernT?.("common.8a0c8397") ?? "上移")) : null,
                    entry ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy || (data?.global || []).filter(function (item) { return item.key === entry.key; })[0] === (data?.global || [])[(data?.global || []).length - 1], onClick: function () { void moveEntry(entry, 1); } }, (globalThis.__dshTavernT?.("common.05c46fa3") ?? "下移")) : null,
                    extra || null,
                    h("span", { className: "dsh-tavern-rx-spacer" }),
                    h("span", { className: "dsh-tavern-rx-dirty" }, dirty ? (globalThis.__dshTavernT?.("regexLibrary.4123f1fa") ?? "未保存") : ""),
                    h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { if (entry) { setDrafts(function (current) { const next = { ...current }; delete next[entry.key]; return next; }); setOpenKeys(function (current) { const next = new Set(current); next.delete(entry.key); return next; }); } else setNewDraft(null); setFormError(""); } }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
                    h("button", { className: "dsh-tavern-btn primary dsh-tavern-rx-small", type: "button", disabled: busy || (entry && !dirty), onClick: function () { void saveDraft(entry); } }, (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存"))
                );
            }

            function globalEditor(entry, draft) {
                if (!draft) return null;
                return h("div", { className: "dsh-tavern-rx-editor" },
                    field((globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"), h(InlineField, {
                        kind: "text", label: (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"), hideLabel: true, value: draft.name, disabled: busy, maxLength: 120, trim: false,
                        onCommit: function (text) { patchDraft(entry, { name: text }); }
                    })),
                    field((globalThis.__dshTavernT?.("common.c23292c1") ?? "查找正则"), h(TextArea, {
                        className: "dsh-tavern-rx-code", rows: 3, value: draft.findRegex, spellCheck: false, disabled: busy, label: (globalThis.__dshTavernT?.("common.c23292c1") ?? "查找正则"),
                        onChange: function (text) { patchDraft(entry, { findRegex: text }); }
                    }), (globalThis.__dshTavernT?.("regexLibrary.93bf5a4b") ?? "SillyTavern 格式，支持 /pattern/flags。")),
                    formError ? h("p", { className: "dsh-tavern-rx-error", role: "alert" }, formError) : null,
                    field((globalThis.__dshTavernT?.("common.f56aff4f") ?? "替换内容"), h(TextArea, {
                        className: "dsh-tavern-rx-code", rows: 2, value: draft.replaceString, spellCheck: false, disabled: busy, label: (globalThis.__dshTavernT?.("common.f56aff4f") ?? "替换内容"),
                        onChange: function (text) { patchDraft(entry, { replaceString: text }); }
                    }), (globalThis.__dshTavernT?.("regexLibrary.9c0b95c5") ?? "可用 $1、$<name>、{{match}}，留空表示删除。")),
                    field((globalThis.__dshTavernT?.("regexLibrary.71b9f90d") ?? "作用位置"), placementChips(draft, entry), (globalThis.__dshTavernT?.("regexLibrary.7dee5fb7") ?? "通常只需要「AI 输出」；不选任何位置时这条规则不会运行。")),
                    h("div", { className: "dsh-tavern-rx-field" },
                        h("span", { className: "dsh-tavern-rx-label" }, (globalThis.__dshTavernT?.("regexLibrary.5bfbe824") ?? "作用层")),
                        layerBox(draft, entry)),
                    h("details", { className: "dsh-tavern-rx-advanced" },
                        h("summary", null, (globalThis.__dshTavernT?.("regexLibrary.378a5408") ?? "高级选项"), h("span", { className: "dsh-tavern-rx-hint" }, (globalThis.__dshTavernT?.("regexLibrary.88e28d8a") ?? "深度、修剪、编辑时运行"))),
                        h("div", { className: "dsh-tavern-rx-advanced-body" },
                            h("label", { className: "dsh-tavern-rx-check" },
                                h(Switch, { bare: true, label: (globalThis.__dshTavernT?.("regexLibrary.980a9086") ?? "编辑消息时也运行"), checked: draft.runOnEdit === true, disabled: busy, onChange: function (on) { patchDraft(entry, { runOnEdit: on }); } }),
                                h("span", null, (globalThis.__dshTavernT?.("regexLibrary.980a9086") ?? "编辑消息时也运行"))),
                            h("div", { className: "dsh-tavern-rx-grid" },
                                field((globalThis.__dshTavernT?.("regexLibrary.5a8d2173") ?? "深度范围"), h("div", { className: "dsh-tavern-rx-range" },
                                    h(InlineField, { kind: "number", label: (globalThis.__dshTavernT?.("regexLibrary.3566649c") ?? "最小深度"), hideLabel: true, integer: true, optional: true, min: 0, value: draft.minText, placeholder: (globalThis.__dshTavernT?.("regexLibrary.31793b67") ?? "最小"), disabled: busy, onCommit: function (value) { patchDraft(entry, { minText: value === null ? "" : String(value) }); } }),
                                    h("span", null, (globalThis.__dshTavernT?.("regexLibrary.792bbe6e") ?? "到")),
                                    h(InlineField, { kind: "number", label: (globalThis.__dshTavernT?.("regexLibrary.2044399d") ?? "最大深度"), hideLabel: true, integer: true, optional: true, min: 0, value: draft.maxText, placeholder: (globalThis.__dshTavernT?.("regexLibrary.ed690ebb") ?? "最大"), disabled: busy, onCommit: function (value) { patchDraft(entry, { maxText: value === null ? "" : String(value) }); } })
                                ), (globalThis.__dshTavernT?.("regexLibrary.eba62e98") ?? "0 = 最新一条，留空不限。")),
                                field((globalThis.__dshTavernT?.("regexLibrary.8df5d464") ?? "修剪字符串"), h(InlineField, { kind: "text", label: (globalThis.__dshTavernT?.("regexLibrary.8df5d464") ?? "修剪字符串"), hideLabel: true, trim: false, value: draft.trimText, placeholder: (globalThis.__dshTavernT?.("regexLibrary.ae32efcd") ?? "例如：\\n, 　"), disabled: busy, onCommit: function (text) { patchDraft(entry, { trimText: text }); } }), (globalThis.__dshTavernT?.("regexLibrary.bfa6cff4") ?? "逗号分隔；从捕获内容里去掉。"))
                            )
                        )
                    ),
                    testPanel("global", entry, draft),
                    editorActions(entry, draft)
                );
            }

            function sourceEditor(source, entry) {
                return h("div", { className: "dsh-tavern-rx-editor" },
                    h("p", { className: "dsh-tavern-rx-note" },
                        (globalThis.__dshTavernT?.("regexLibrary.16593aa8") ?? "来自") + (source === "preset" ? (globalThis.__dshTavernT?.("common.5b12ab5c") ?? "本局预设") : (globalThis.__dshTavernT?.("regexLibrary.c1bcdf70") ?? "本局人物卡")) + (globalThis.__dshTavernT?.("regexLibrary.5d498e3c") ?? "，这里的开关只影响本局，不改写") + (source === "preset" ? (globalThis.__dshTavernT?.("regexLibrary.3eed30b3") ?? "预设文件") : (globalThis.__dshTavernT?.("regexLibrary.ff3759b2") ?? "人物卡文件")) + "。"),
                    field((globalThis.__dshTavernT?.("common.c23292c1") ?? "查找正则"), h("pre", { className: "dsh-tavern-rx-code" }, entry.findRegex || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）"))),
                    field((globalThis.__dshTavernT?.("common.f56aff4f") ?? "替换内容"), h("pre", { className: "dsh-tavern-rx-code" }, entry.replaceString || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）"))),
                    h("div", { className: "dsh-tavern-rx-meta" },
                        h("div", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.bfe85c14", { p0: regexPlacementText(entry) }) : ("作用位置：" + regexPlacementText(entry)))),
                        h("div", null, (globalThis.__dshTavernT?.("regexLibrary.fa526c0c") ?? "作用层：") + regexLayerText(entry) + (entry.runOnEdit ? (globalThis.__dshTavernT?.("regexLibrary.79907e14") ?? " · 编辑时运行") : "")),
                        h("div", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.b3599831", { p0: entry.minDepth === null || entry.minDepth === undefined ? "0" : entry.minDepth, p1: entry.maxDepth === null || entry.maxDepth === undefined ? "∞" : entry.maxDepth }) : ("深度：" + (entry.minDepth === null || entry.minDepth === undefined ? "0" : entry.minDepth) + "–" + (entry.maxDepth === null || entry.maxDepth === undefined ? "∞" : entry.maxDepth)))),
                        h("div", null, (globalThis.__dshTavernT?.("regexLibrary.64b3b59a") ?? "来源：") + (entry.sourceEnabled ? (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用") : (globalThis.__dshTavernT?.("common.d989e551") ?? "停用")) + (globalThis.__dshTavernT?.("regexLibrary.f10860ba") ?? " · 本局：") + (entry.enabled ? (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用") : (globalThis.__dshTavernT?.("common.d989e551") ?? "停用")))
                    ),
                    h("div", { className: "dsh-tavern-rx-actions" },
                        h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { void copyToGlobal(entry); } }, (globalThis.__dshTavernT?.("regexLibrary.58ffaefa") ?? "复制到全局")),
                        entry.overridden ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { void setOverride(source, entry, null); } }, (globalThis.__dshTavernT?.("regexLibrary.51fd91ca") ?? "恢复跟随来源")) : null,
                        h("span", { className: "dsh-tavern-rx-spacer" }),
                        h("span", { className: "dsh-tavern-rx-dirty" }, entry.overridden ? (globalThis.__dshTavernT?.("regexLibrary.fc4d086a") ?? "本局覆盖已生效") : "")
                    ),
                    testPanel(source, entry, null)
                );
            }

            function groupHead(source, title, count, subtitle, actions) {
                return h("div", { className: "dsh-tavern-rx-group-head" },
                    h("div", { className: "dsh-tavern-rx-group-title" },
                        h("span", { className: "dsh-tavern-rx-dot " + source }),
                        h("b", null, title),
                        h("span", { className: "dsh-tavern-rx-count" }, String(count)),
                        subtitle ? h("span", { className: "dsh-tavern-rx-group-sub" }, subtitle) : null
                    ),
                    actions ? h("div", { className: "dsh-tavern-rx-group-actions" }, actions) : null
                );
            }

            function empty(text) {
                return h(EmptyState, { compact: true, text: text });
            }

            function globalSection() {
                const entries = (data?.global || []).filter(matches);
                const allEnabled = (data?.global || []).length > 0 && (data?.global || []).every(function (entry) { return entry.enabled; });
                return h("section", { key: "global", className: "dsh-tavern-rx-group" },
                    groupHead("global", (globalThis.__dshTavernT?.("regexLibrary.ae73b717") ?? "全局正则"), data?.global?.length || 0,
                        (globalThis.__dshTavernT?.("regexLibrary.d422e415") ?? "所有存档生效 · 最先执行 · tavern-extension-settings.json › regex"),
                        h("button", {
                            className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy || !data?.global?.length,
                            onClick: function () {
                                const scripts = (data?.global || []).map(function (entry) { return { ...regexEntryScript(entry), enabled: !allEnabled }; });
                                void writeGlobal(scripts, allEnabled ? (globalThis.__dshTavernT?.("regexLibrary.fa1ebe39") ?? "已停用全部全局正则。") : (globalThis.__dshTavernT?.("regexLibrary.cc3f1f94") ?? "已启用全部全局正则。"));
                            }
                        }, allEnabled ? (globalThis.__dshTavernT?.("regexLibrary.f721a819") ?? "全部停用") : (globalThis.__dshTavernT?.("regexLibrary.6bc71e03") ?? "全部启用"))),
                    newDraft ? newDraftRow() : null,
                    entries.length ? entries.map(function (entry) { return row("global", entry); }) : (!newDraft ? empty(query || stateFilter !== "all" ? (globalThis.__dshTavernT?.("regexLibrary.e0444314") ?? "没有匹配的全局正则。") : (globalThis.__dshTavernT?.("regexLibrary.bb543c56") ?? "暂无全局正则。点「新建」写一条，或从酒馆导入。")) : null)
                );
            }

            function newDraftRow() {
                return h("article", { key: "__new__", className: "dsh-tavern-rx-row is-open is-new" },
                    h("div", { className: "dsh-tavern-rx-row-head" },
                        h("div", { className: "dsh-tavern-rx-row-main" },
                            h("div", { className: "dsh-tavern-rx-row-title" }, h("b", null, (globalThis.__dshTavernT?.("regexLibrary.8a7eb1ff") ?? "新建正则")), h("span", { className: "dsh-tavern-rx-tag dirty" }, (globalThis.__dshTavernT?.("regexLibrary.4123f1fa") ?? "未保存"))),
                            h("div", { className: "dsh-tavern-rx-row-preview" }, h("code", null, newDraft.findRegex || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")), " → ", h("code", null, newDraft.replaceString || (globalThis.__dshTavernT?.("regexLibrary.de7b5462") ?? "（删除匹配）")))
                        )
                    ),
                    globalEditor(null, newDraft)
                );
            }

            function sourceSection(source) {
                const group = source === "preset" ? data?.preset : data?.card;
                const label = source === "preset" ? (globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设") : (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡");
                if (!group) {
                    return h("section", { key: source, className: "dsh-tavern-rx-group" },
                        groupHead(source, label, 0, source === "preset" ? (globalThis.__dshTavernT?.("regexLibrary.bb221dc9") ?? "本局没有预设快照") : (globalThis.__dshTavernT?.("regexLibrary.33263b24") ?? "本局没有绑定人物卡")),
                        empty(source === "preset" ? (globalThis.__dshTavernT?.("regexLibrary.83d418eb") ?? "本局没有载入预设，或预设没有正则。") : (globalThis.__dshTavernT?.("regexLibrary.76a7f410") ?? "本局没有绑定人物卡，或人物卡没有正则。")));
                }
                const entries = group.scripts.filter(matches);
                return h("section", { key: source, className: "dsh-tavern-rx-group" },
                    groupHead(source, label + " · " + group.name, group.scripts.length,
                        (source === "preset" ? (globalThis.__dshTavernT?.("regexLibrary.1b6e546c") ?? "本局预设快照") : (globalThis.__dshTavernT?.("regexLibrary.c1bcdf70") ?? "本局人物卡")) + " · " + group.path,
                        null),
                    entries.length ? entries.map(function (entry) { return row(source, entry); }) : empty(query || stateFilter !== "all" ? (globalThis.__dshTavernT?.("regexLibrary.92d9911b") ?? "没有匹配的正则。") : (globalThis.__dshTavernT?.("regexLibrary.ad78e8a0") ?? "这一层没有正则。"))
                );
            }

            function chainPanel() {
                const result = chainResult;
                const options = regexPreviewOptions(chainTest);
                function patchChain(patch) {
                    setChainTest(current => ({ ...current, ...patch }));
                    setChainResult(null);
                }
                function runChain() {
                    const items = enabledScripts();
                    return runPreview(items.map(item => regexEntryScript(item.entry)), chainTest, options, result => setChainResult({ result, items }));
                }
                return h("details", {
                    className: "dsh-tavern-rx-chain", open: chainOpen,
                    onToggle: function (event) { setChainOpen(event.currentTarget.open); }
                },
                    h("summary", null, (globalThis.__dshTavernT?.("regexLibrary.5d2ba240") ?? "全链路试运行"), h("span", { className: "dsh-tavern-rx-hint" }, (globalThis.__dshTavernT?.("regexLibrary.4849fff7") ?? "全局 → 预设 → 人物卡"))),
                    h("div", { className: "dsh-tavern-rx-chain-body" },
                        previewControls(chainTest, options, patchChain),
                        h(TextArea, {
                            className: "dsh-tavern-rx-code", rows: 5, value: chainTest.input ?? REGEX_SAMPLE, spellCheck: false, disabled: busy, label: (globalThis.__dshTavernT?.("regexLibrary.789960fa") ?? "全链路试运行文本"),
                            onChange: input => patchChain({ input })
                        }),
                        h("div", { className: "dsh-tavern-rx-chain-tools" },
                            h("button", { className: "dsh-tavern-btn", type: "button", disabled: busy, onClick: function () { void runChain(); } }, (globalThis.__dshTavernT?.("common.0c3acd44") ?? "运行")),
                            result ? h("span", { className: "dsh-tavern-rx-test-meta" }, result.result.applied.length + (globalThis.__dshTavernT?.("regexLibrary.6ed75c34") ?? " 条命中") + (result.result.warnings.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.0930c9be", { p0: result.result.warnings.length }) : (" · " + result.result.warnings.length + " 个警告")) : "")) : null
                        ),
                        previewDiagnostics(result?.result),
                        result ? h("div", { className: "dsh-tavern-rx-steps" },
                            result.result.applied.map(function (applied) {
                                const item = result.items[applied.index];
                                if (!item) return null;
                                return h("div", { key: applied.index, className: "dsh-tavern-rx-step" },
                                    h("span", { className: "dsh-tavern-rx-dot " + item.source }),
                                    h("span", { className: "dsh-tavern-rx-step-name" }, regexSourceLabel(item.source) + " · " + item.entry.name),
                                    h("span", { className: "dsh-tavern-rx-step-n" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.2916bae4", { p0: applied.matches }) : (applied.matches + " 处")))
                                );
                            })) : null,
                        result ? h("pre", { className: "dsh-tavern-rx-test-out" }, result.result.text || (globalThis.__dshTavernT?.("common.c6db2737") ?? "（空）")) : null,
                        result && result.result.warnings.length ? h("p", { className: "dsh-tavern-rx-error" }, result.result.warnings.join("\n")) : null
                    )
                );
            }

            if (data === null) {
                return h("div", { className: "dsh-tavern-user-profile dsh-tavern-rx" },
                    h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("common.195e738d") ?? "正则库"))),
                    h("div", { className: "dsh-tavern-user-profile-body" },
                        error ? h("p", { role: "alert" }, error) : h(PanelLoading, { label: (globalThis.__dshTavernT?.("regexLibrary.5df5baed") ?? "正在读取正则…") })));
            }

            return h("div", { className: "dsh-tavern-user-profile dsh-tavern-rx" },
                h("div", { className: "dsh-tavern-status-head dsh-tavern-rx-head" },
                    h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("common.195e738d") ?? "正则库")),
                    h("div", { className: "dsh-tavern-rx-head-actions dsh-tavern-library-head-actions" },
                        h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { void load(); } }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新")),
                        h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { importInput.current?.click(); } }, (globalThis.__dshTavernT?.("common.60e2bcad") ?? "导入")),
                        h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: exportAll }, (globalThis.__dshTavernT?.("common.18889679") ?? "导出")),
                        h("button", { className: "dsh-tavern-btn primary dsh-tavern-rx-small", type: "button", disabled: busy || !!newDraft, onClick: startNew }, (globalThis.__dshTavernT?.("common.0cda8d1c") ?? "新建"))
                    )
                ),
                h("input", { type: "file", ref: importInput, multiple: true, accept: ".json,application/json", style: { display: "none" },
                    onChange: function (event) {
                        const files = Array.from(event.target.files || []);
                        event.target.value = "";
                        if (files.length) void importFiles(files);
                    }
                }),
                h("div", { className: "dsh-tavern-user-profile-body dsh-tavern-rx-body" },
                    h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("regexLibrary.a90ce371") ?? "管理会作用于正文的正则。执行顺序：全局 → 预设 → 人物卡。全局改动立即生效；预设和人物卡只显示本局来源，开关只影响本局，不修改来源文件。")),
                    h("div", { className: "dsh-tavern-rx-stats" },
                        h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.2a23e842", { p0: counts.all }) : (counts.all + " 条"))),
                        h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.e5139c84", { p0: enabledCount }) : (enabledCount + " 条启用"))),
                        data.preset ? h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.b09e297a", { p0: data.preset.name }) : ("预设 " + data.preset.name))) : null,
                        data.card ? h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("regexLibrary.9c531231", { p0: data.card.name }) : ("人物卡 " + data.card.name))) : null
                    ),
                    error ? h("p", { className: "dsh-tavern-rx-error", role: "alert" }, error) : null,
                    notice ? h("p", { className: "dsh-tavern-rx-notice", role: "status" }, notice) : null,
                    chainPanel(),
                    h("div", { className: "dsh-tavern-rx-toolbar" },
                        h(SearchBox, {
                            bare: true, inputClassName: "dsh-tavern-rx-search", label: (globalThis.__dshTavernT?.("regexLibrary.f2416ae7") ?? "搜索正则"), placeholder: (globalThis.__dshTavernT?.("regexLibrary.89e701ef") ?? "搜索名称、查找规则或替换内容"),
                            value: query, onChange: setQuery
                        }),
                        h("div", { className: "dsh-tavern-rx-filters" },
                            (playMode ? [["all", (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")], ["global", (globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局")], ["preset", (globalThis.__dshTavernT?.("common.9a0158b4") ?? "预设")], ["card", (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡")]] : [["all", (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")], ["global", (globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局")]]).map(function (item) {
                                return h("button", {
                                    key: item[0], type: "button",
                                    className: "dsh-tavern-rx-filter" + (filter === item[0] ? " is-on" : ""),
                                    onClick: function () { setFilter(item[0]); }
                                }, item[1], h("span", { className: "dsh-tavern-rx-filter-count" }, String(counts[item[0]])));
                            })
                        ),
                        h("div", { className: "dsh-tavern-rx-state-filters", role: "group", "aria-label": (globalThis.__dshTavernT?.("regexLibrary.e9e418eb") ?? "按启用状态筛选") },
                            h("span", { className: "dsh-tavern-rx-state-label" }, (globalThis.__dshTavernT?.("common.62e951a6") ?? "状态")),
                            [["all", (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")], ["enabled", (globalThis.__dshTavernT?.("common.25d28431") ?? "已启用")], ["disabled", (globalThis.__dshTavernT?.("common.6c7dcbb7") ?? "已停用")]].map(function (item) {
                                return h("button", {
                                    key: item[0], type: "button",
                                    "aria-pressed": stateFilter === item[0] ? "true" : "false",
                                    className: "dsh-tavern-rx-filter dsh-tavern-rx-state-filter" + (stateFilter === item[0] ? " is-on" : ""),
                                    onClick: function () { setStateFilter(item[0]); }
                                }, item[1], h("span", { className: "dsh-tavern-rx-filter-count" }, String(stateCounts[item[0]])));
                            })
                        )
                    ),
                    h("div", { className: "dsh-tavern-rx-bulk", role: "group", "aria-label": (globalThis.__dshTavernT?.("common.eae7c2c8") ?? "批量操作") },
                        h("span", { className: "dsh-tavern-rx-bulk-count" }, selectedCount > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.898bc958", { p0: selectedCount }) : ("已选 " + selectedCount + " 条")) : (globalThis.__dshTavernT?.("common.53e2db70") ?? "未选择")),
                        h("button", {
                            className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button",
                            disabled: busy || visibleEntries.length === 0, onClick: selectAllVisible,
                            title: (globalThis.__dshTavernT?.("regexLibrary.efb99a1a") ?? "选择当前筛选下的全部规则")
                        }, (globalThis.__dshTavernT?.("regexLibrary.9543da0f") ?? "全选当前")),
                        selectedCount > 0 ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: clearSelected }, (globalThis.__dshTavernT?.("common.7b15e5e8") ?? "清除")) : null,
                        selectedCount > 0 ? h("span", { className: "dsh-tavern-rx-spacer" }) : null,
                        selectedCount > 0 ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { void bulkSetEnabled(true); } }, (globalThis.__dshTavernT?.("common.d4e9ca3d") ?? "启用")) : null,
                        selectedCount > 0 ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: function () { void bulkSetEnabled(false); } }, (globalThis.__dshTavernT?.("common.d989e551") ?? "停用")) : null,
                        selectedCount > 0 ? h("button", { className: "dsh-tavern-btn dsh-tavern-rx-small", type: "button", disabled: busy, onClick: bulkExport }, (globalThis.__dshTavernT?.("common.18889679") ?? "导出")) : null,
                        selectedCount > 0 ? h("button", {
                            className: "dsh-tavern-btn danger dsh-tavern-rx-small", type: "button",
                            disabled: busy, onClick: function () { void bulkDelete(); },
                            title: (globalThis.__dshTavernT?.("regexLibrary.4a766b0f") ?? "只删除选中的全局正则；预设/人物卡规则来自来源文件")
                        }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除")) : null
                    ),
                    (filter === "all" || filter === "global") ? globalSection() : null,
                    playMode && (filter === "all" || filter === "preset") ? sourceSection("preset") : null,
                    playMode && (filter === "all" || filter === "card") ? sourceSection("card") : null,
                    !playMode ? h("p", { className: "dsh-tavern-rx-empty" }, (globalThis.__dshTavernT?.("regexLibrary.5f9b7f4a") ?? "打开一局游玩会话后，这里会显示本局预设与人物卡自带的正则。")) : null,
                    h("p", { className: "dsh-tavern-rx-footer" }, (globalThis.__dshTavernT?.("regexLibrary.5a81665a") ?? "预设/人物卡的正则来自本局快照；开关只影响本局，要修改来源文件请到预设编辑器或人物卡工作台。"))
                )
            );
        }
