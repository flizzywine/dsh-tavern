        function GuideLibraryTab(props) {
            const Modern = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.SkillsAndGuides?.GuideLibraryTabUi;
            if (Modern) return React.createElement(Modern, { ...props, legacyHelpers: { rpc, useTavernConfirm, askTavernText, tavernDataChangeAffects, liveTavernView, notifyTavernDataChanged, PanelLoading, EmptyState } });
            return React.createElement(GuideLibraryTabLegacy, props);
        }
        function GuideLibraryTabLegacy(props) {
            const h = React.createElement;
            const sessionId = props.scope?.sessionId;
            const [editing, setEditing] = React.useState(null);
            const [drafts, setDrafts] = React.useState([]);
            const [items, setItems] = React.useState(null);
            const [busy, setBusy] = React.useState(false);
            const [notice, setNotice] = React.useState("");
            const [error, setError] = React.useState("");
            const askConfirm = useTavernConfirm(sessionId);
            async function refresh() {
                setError("");
                try { setItems((await rpc("listGuideLibrary", {}, sessionId)).items); }
                catch (err) { setError(String(err.message || err)); }
            }
            React.useEffect(() => {
                refresh();
                const onData = event => { if (tavernDataChangeAffects(event, ["guide-library"], "guide-library")) refresh(); };
                window.addEventListener("dsh-tavern-data-changed", onData);
                return () => window.removeEventListener("dsh-tavern-data-changed", onData);
            }, [sessionId]);
            async function load(id) {
                setBusy(true); setError(""); setNotice("");
                try {
                    await rpc("loadGuideLibrary", { id }, sessionId);
                    liveTavernView.invalidate(sessionId);
                    setNotice((globalThis.__dshTavernT?.("guideLibrary.0bff5128") ?? "已加载到本局，保留已有指导并跳过重复内容。"));
                } catch (err) { setError(String(err.message || err)); }
                finally { setBusy(false); }
            }
            async function update(item, patch) {
                setBusy(true); setError(""); setNotice("");
                try {
                    await rpc("updateGuideLibrary", { id: item.id, expected: item, ...patch }, sessionId);
                    setEditing(null); await refresh();
                    notifyTavernDataChanged(["guide-library"], "guide-library");
                    setNotice((globalThis.__dshTavernT?.("guideLibrary.8274135e") ?? "已保存到 Guide 库，已加载到游戏的指导不变。"));
                } catch (err) { setError(String(err.message || err)); }
                finally { setBusy(false); }
            }
            async function remove(item) {
                if (!await askConfirm((globalThis.__dshTavernT?.("guideLibrary.72b9c65f") ?? "已加载到游戏的指导不受影响。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("guideLibrary.c2e4ac7f", { p0: item.name }) : ("删除 Guide 方案“" + item.name + "”？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "guide" })) return;
                setBusy(true); setError(""); setNotice("");
                try {
                    await rpc("deleteGuideLibrary", { id: item.id, expected: item }, sessionId);
                    await refresh();
                    notifyTavernDataChanged(["guide-library"], "guide-library");
                    setNotice((globalThis.__dshTavernT?.("guideLibrary.66b7adac") ?? "已从 Guide 库删除该方案。"));
                } catch (err) { setError(String(err.message || err)); }
                finally { setBusy(false); }
            }
            async function rename(item) {
                const name = await askTavernText({ title: (globalThis.__dshTavernT?.("guideLibrary.7bedd1e3") ?? "重命名 Guide 方案"), initialValue: item.name, maxLength: 80 });
                if (name && name !== item.name) await update(item, { name });
            }
            return h("div", { className: "dsh-tavern-user-profile" },
                h("div", { className: "dsh-tavern-status-head" }, h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("common.75f5f0a8") ?? "Guide 库")), h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: refresh }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"))),
                h("div", { className: "dsh-tavern-user-profile-body" },
                    h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("guideLibrary.b4f6aaa8") ?? "Guide 会注入模型上下文，用来引导剧情走向和文风。在酒馆状态中保存本局 Guide，在这里选择方案加载。加载会追加到本局，不替换已有指导。")),
                    error ? h("p", { role: "alert" }, error) : null,
                    notice ? h("p", { role: "status" }, notice) : null,
                    items === null ? h(PanelLoading, { label: (globalThis.__dshTavernT?.("guideLibrary.a503a5b6") ?? "正在读取 Guide 库…") }) : !items.length ? h(EmptyState, { noun: (globalThis.__dshTavernT?.("guideLibrary.0fee25f0") ?? "方案") }) : items.map(item =>
                        h("section", { key: item.id, className: "dsh-tavern-guide-library" },
                            h("div", { className: "dsh-tavern-guide-heading" }, h("h3", null, item.name), h("button", { className: "dsh-tavern-btn", disabled: busy || !!editing, onClick: () => rename(item) }, (globalThis.__dshTavernT?.("common.1cd80fd7") ?? "重命名"))),
                            editing?.id === item.id ? null : h("details", null, h("summary", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("guideLibrary.174cc731", { p0: item.guides.length }) : ("查看指导（" + item.guides.length + " 条）"))), item.guides.map((text, index) => h("p", { key: index, className: "dsh-tavern-guide-text" }, text))),
                            editing?.id === item.id ? h("div", { className: "dsh-tavern-guide-editor" },
                                h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("guideLibrary.0302fbfd") ?? "可增加、删除或修改 Guide，点击保存修改后生效。")),
                                drafts.map((text, index) => h("div", { key: index },
                                    h("label", null, "Guide " + (index + 1), h("textarea", { className: "dsh-tavern-regen-input", rows: 3, value: text, maxLength: 2000, disabled: busy, onChange: event => setDrafts(drafts.map((value, n) => n === index ? event.target.value : value)) })),
                                    h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => setDrafts(drafts.filter((_, n) => n !== index)) }, (globalThis.__dshTavernT?.("guideLibrary.444e1c76") ?? "删除这条 Guide")))),
                                h("div", { className: "dsh-tavern-guide-actions" },
                                    h("button", { className: "dsh-tavern-btn", disabled: busy || drafts.length >= 20, onClick: () => setDrafts([...drafts, ""]) }, (globalThis.__dshTavernT?.("guideLibrary.b908ba7a") ?? "添加 Guide")),
                                    h("button", { className: "dsh-tavern-btn", disabled: busy || !drafts.length || drafts.some(text => !text.trim()), onClick: () => update(editing, { guides: drafts }) }, (globalThis.__dshTavernT?.("common.60b4ae90") ?? "保存修改")),
                                    h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => setEditing(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")))) : h("div", { className: "dsh-tavern-guide-actions" },
                                h("button", { className: "dsh-tavern-btn primary", disabled: busy || !!editing || !sessionId, onClick: () => load(item.id) }, (globalThis.__dshTavernT?.("guideLibrary.3c11bc8d") ?? "加载到本局")),
                                h("button", { className: "dsh-tavern-btn", disabled: busy || !!editing, onClick: () => { setEditing(item); setDrafts([...item.guides]); setError(""); setNotice(""); } }, (globalThis.__dshTavernT?.("common.c9c77517") ?? "修改")),
                                h("button", { className: "dsh-tavern-btn danger", disabled: busy || !!editing, onClick: () => remove(item) }, (globalThis.__dshTavernT?.("guideLibrary.5ce5cf57") ?? "删除方案")))))));
        }
