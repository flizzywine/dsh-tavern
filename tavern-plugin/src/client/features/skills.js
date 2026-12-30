		// Stable identity: the host's MarkdownText memoizes on `labels`, and a fresh
		// object per render throws away its render cache (same rule as the message frame).
		const tavernSkillsMarkdownLabels = { code: { copyLabel: (globalThis.__dshTavernT?.("common.4edd1d00") ?? "复制"), copiedLabel: (globalThis.__dshTavernT?.("common.e381a576") ?? "已复制") }, footnotes: (globalThis.__dshTavernT?.("common.49a132a7") ?? "脚注") };
		function TavernSkillsTab(props) {
            const askConfirm = useTavernConfirm(props.sessionId || props.scope?.sessionId);
			const h = React.createElement;
			const navigation = useDshListReturn();
			const { desktop } = navigation;
			const [query, setQuery] = React.useState("");
			const [groups, setGroups] = React.useState({});
			const [matches, setMatches] = React.useState({});
			const search = React.useRef(null);
			const [skills, setSkills] = React.useState([]);
			const [opened, setOpened] = React.useState(null);
            const [skillDraft, setSkillDraft] = React.useState(null);
            const [skillPreview, setSkillPreview] = React.useState(false);
            const [dragging, setDragging] = React.useState(null);
            const [dropGroup, setDropGroup] = React.useState(null);
			const [busy, setBusy] = React.useState(false);
			const [notice, setNotice] = React.useState("");
			const importInput = React.useRef(null);
			const refreshVersion = React.useRef(0);
			const defaultSwitchId = React.useId();
			const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("common.7b0eeec8") ?? "Skill 库"));
			const roles = [["card", (globalThis.__dshTavernT?.("skills.90ff6e4b") ?? "卡片 Agent")], ["foreground", (globalThis.__dshTavernT?.("common.89408f6d") ?? "前台")], ["background", (globalThis.__dshTavernT?.("common.579e1d73") ?? "后台")]];
			async function refresh() {
				const version = ++refreshVersion.current;
				const result = await rpc("listSkills", {}, props.sessionId);
				if (version === refreshVersion.current) setSkills(result.skills || []);
			}
			// A single SKILL.md, or a .zip of the skill folder (SKILL.md plus references/*.md).
			async function importSkill(file) {
				if (!file) return;
				const zip = /\.zip$/i.test(file.name);
				if (!zip && !/\.md$/i.test(file.name)) throw new Error((globalThis.__dshTavernT?.("skills.9eecbd41") ?? "请选择 SKILL.md 或 Skill 文件夹的 .zip 压缩包"));
				if (file.size > 50 * 1024 * 1024) throw new Error((globalThis.__dshTavernT?.("skills.f43c438d") ?? "文件不能超过 50 MiB"));
				const bytes = new Uint8Array(await file.arrayBuffer());
				const payload = zip ? { fileB64: bytesToBase64(bytes) } : { text: decodeTextResource(bytes.buffer) };
				let result = await rpc("importSkill", payload, props.sessionId);
				if (result.conflict) {
					if (!await askConfirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("skills.1bed0c32", { p0: result.name }) : ("已有同名 Skill「" + result.name + "」，用导入的版本覆盖？")))) return;
					result = await rpc("importSkill", Object.assign({ overwrite: true }, payload), props.sessionId);
				}
				await refresh();
				const skipped = Array.isArray(result.skipped) && result.skipped.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("skills.27151cb7", { p0: result.skipped.length }) : ("；忽略了 " + result.skipped.length + " 个非 references/*.md 文件")) : "";
				setNotice((globalThis.__dshTavernT?.("skills.c6a5fcc0") ?? "已导入 Skill「") + result.skill.name + "」" + (result.skill.overwritten ? (globalThis.__dshTavernT?.("skills.8f666f9e") ?? "（已覆盖）") : "") + skipped);
			}
			async function run(action) {
				setBusy(true); setError(""); setNotice("");
				try { await action(); } catch (err) { setError(String(err.message || err)); }
				finally { setBusy(false); }
			}
			function setWritingDefault(name, enabled) {
				return run(async () => {
					await rpc("setDefaultWritingSkill", { name, enabled }, props.sessionId);
					++refreshVersion.current;
					setSkills(items => items.map(skill => skill.name === name ? { ...skill, defaultEnabled: enabled } : skill));
					setNotice((globalThis.__dshTavernT?.("skills.b9bf2393") ?? "已保存，新游戏生效"));
				});
			}
			React.useEffect(function () {
				run(refresh);
				function update() { refresh().catch(err => setError(String(err.message || err))); }
				window.addEventListener("focus", update);
				return function () { ++refreshVersion.current; window.removeEventListener("focus", update); };
			}, [props.sessionId]);
			function openSkill(skill, group) {
				run(async () => {
					const result = await rpc("getSkill", { name: skill.name }, props.sessionId);
					navigation.remember(group + ":" + skill.name);
					setOpened(result);
				});
			}
            if (opened) {
                const document = skillDraft || opened;
                const markdown = text => h(DshUi.MarkdownText, { text, labels: tavernSkillsMarkdownLabels });
                const editor = (label, value, onChange) => h("textarea", { className: "dsh-skill-editor", "aria-label": label, value, disabled: busy, spellCheck: false, onChange: e => onChange(e.target.value) });
                return h("div", { className: "dsh-tavern-resources dsh-tavern-skills" },
                    h(DshPanelHeader, {
                        className: "dsh-skill-toolbar", title: opened.skill.name,
                        back: {
                            label: globalThis.__dshTavernT?.("common.4968e7f6") ?? "← 返回", disabled: busy,
                            onClick: async () => {
                                if (skillDraft && !await askConfirm(globalThis.__dshTavernT?.("common.a858e8aa") ?? "放弃未保存的修改？")) return;
                                setSkillDraft(null);
                                setOpened(null);
                            }
                        }
                    }, desktop ? null : h("span", { className: "dsh-tavern-spacer" }),
                        skillDraft ? h(desktop ? "div" : React.Fragment, desktop ? { className: "dsh-ui-actions" } : null,
                            h("button", { className: "dsh-tavern-btn", onClick: () => setSkillPreview(!skillPreview) }, skillPreview ? (globalThis.__dshTavernT?.("skills.3a481bc7") ?? "继续编辑") : (globalThis.__dshTavernT?.("skills.de61aa8e") ?? "预览")),
                            h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => setSkillDraft(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
                            h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => run(async () => { await rpc("editSkill", { name: opened.skill.name, content: skillDraft.skill.content, references: skillDraft.references }, props.sessionId); setOpened(await rpc("getSkill", { name: opened.skill.name }, props.sessionId)); setSkillDraft(null); await refresh(); }) }, busy ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存"))
                        ) : h("button", { className: "dsh-tavern-btn", onClick: () => { setSkillPreview(false); setSkillDraft(JSON.parse(JSON.stringify(opened))); } }, (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑"))),
                    error ? h("p", { role: "alert", className: "dsh-tavern-dock-error" }, error) : null,
                    h("div", { className: "dsh-tavern-resource-body dsh-tavern-skill-content" },
                        desktop && !skillDraft && opened.skill.description ? h("p", { className: "dsh-ui-panel-subtitle" }, opened.skill.description) : null,
                        h("article", { className: "dsh-skill-document" },
                            skillDraft && !skillPreview ? editor((globalThis.__dshTavernT?.("skills.5f4d8098") ?? "Skill 正文"), document.skill.content, content => setSkillDraft({ ...skillDraft, skill: { ...skillDraft.skill, content } })) : markdown(document.skill.content.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, ""))),
                        (document.references || []).map(ref => h("details", { key: ref.path, className: "dsh-skill-reference" },
                            h("summary", null, ref.path),
                            h("div", { className: "dsh-skill-document" }, skillDraft && !skillPreview ? editor(ref.path, ref.content, content => setSkillDraft({ ...skillDraft, references: skillDraft.references.map(item => item.path === ref.path ? { ...item, content } : item) })) : markdown(ref.content))))));
            }
			const title = globalThis.__dshTavernT?.("common.7b0eeec8") ?? "Skill 库";
			const hint = globalThis.__dshTavernT?.("skills.2c223f80") ?? "拖动 Skill 调整用途，不需要的 Skill 可直接删除。";
			const needle = desktop ? query.trim().toLowerCase() : "";
			const [folded, setFolded] = needle ? [matches, setMatches] : [groups, setGroups];
			const visible = needle ? skills.filter(skill => (skill.name + " " + (skill.description || "")).toLowerCase().includes(needle)) : skills;
			return h("div", { className: "dsh-tavern-resources dsh-tavern-skills" },
				h(DshPanelHeader, {
					title, help: desktop ? h(HelpTip, { label: globalThis.__dshTavernT?.("common.b6f80951", { p0: title }) ?? title + "说明" }, hint) : null
				},
					h("input", { ref: importInput, type: "file", accept: ".md,.zip,text/markdown,application/zip", hidden: true, onChange: event => { const file = event.target.files && event.target.files[0]; event.target.value = ""; run(() => importSkill(file)); } }),
					h("button", { className: "dsh-tavern-btn", disabled: busy, title: (globalThis.__dshTavernT?.("skills.8efc7d3d") ?? "导入 SKILL.md，或包含 SKILL.md 与 references/ 的文件夹压缩包"), onClick: () => importInput.current && importInput.current.click() }, (globalThis.__dshTavernT?.("skills.b44d3227") ?? "导入 Skill")),
					h("button", { className: "dsh-tavern-btn", disabled: busy, onClick: () => run(refresh) }, (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"))),
				desktop ? h(SearchBox, {
					bare: true, inputClassName: "dsh-ui-panel-search", inputRef: search,
					label: (globalThis.__dshTavernT?.("common.f0409080") ?? "搜索") + " Skill",
					value: query, onChange: text => { setQuery(text); setMatches({}); }
				}) : h("p", { className: "dsh-tavern-question-sub" }, hint),
				error ? h("div", { role: "alert", className: "dsh-tavern-dock-error" }, error) : null,
				notice ? h("p", { role: "status", className: "dsh-tavern-question-sub" }, notice) : null,
				h("div", { className: "dsh-tavern-resource-body", ref: navigation.ref },
					needle && !visible.length ? h(EmptyState, { query: query.trim(), onClear: () => { setQuery(""); search.current?.focus(); } }) : roles.map(([group, title]) => {
                    const items = visible.filter(skill => skill.agents.includes(group) || (!skill.agents.length && group === (skill.purpose === "writing" ? "foreground" : skill.purpose === "background" || skill.purpose === "image" ? "background" : "card")));
                    // Keep all three drop targets available, including empty groups.
                    if (needle && !items.length && !dragging) return null;
                    return h("details", { key: group, open: !desktop || !folded[group], className: "dsh-tavern-skill-group" + (dropGroup === group ? " is-drop-target" : ""),
                        onDragOver: event => { if (!dragging || busy) return; event.preventDefault(); event.dataTransfer.dropEffect = "move"; setDropGroup(group); },
                        onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setDropGroup(null); },
                        onDrop: event => {
                            event.preventDefault(); setDropGroup(null); setDragging(null);
                            if (!dragging || busy || dragging.group === group) return;
                            const skill = skills.find(item => item.name === dragging.name);
                            if (!skill) return;
                            const agents = Array.from(new Set(skill.agents.filter(role => role !== dragging.group).concat(group)));
                            run(async () => { await rpc("assignSkill", { name: skill.name, agents }, props.sessionId); await refresh(); });
                        } },
                        h("summary", desktop ? { onClick: event => {
                            event.preventDefault();
                            setFolded(previous => ({ ...previous, [group]: !previous[group] }));
                        } } : null, title, h("span", { className: "dsh-tavern-skill-count" }, items.length)),
                        items.length ? items.map(skill => h("section", { key: skill.name, draggable: !busy, className: "dsh-tavern-skill-row" + (dragging?.name === skill.name && dragging.group === group ? " is-dragging" : ""),
                            onDragStart: event => { event.dataTransfer.setData("text/plain", skill.name); event.dataTransfer.effectAllowed = "move"; setDragging({ name: skill.name, group }); },
                            onDragEnd: () => { setDragging(null); setDropGroup(null); } },
					h("div", { className: "dsh-tavern-resource-group-title" },
						h("span", { className: "dsh-tavern-skill-grip", "aria-hidden": true }, "⠿"),
						h("button", {
							className: "dsh-tavern-resource-name dsh-tavern-resource-open", disabled: busy,
							"data-dsh-list-key": navigation.keyFor(group + ":" + skill.name),
							"aria-label": desktop ? skill.name : undefined, title: desktop ? skill.description : undefined,
							onClick: () => openSkill(skill, group)
						}, skill.name, desktop && skill.description ? h("span", { className: "dsh-ui-panel-subtitle" }, skill.description) : null),
						h("span", { className: "dsh-tavern-resource-meta" }, skill.source === "builtin" ? (globalThis.__dshTavernT?.("common.09ceea76") ?? "内置") : skill.source === "plugin" ? (globalThis.__dshTavernT?.("common.76fcd732") ?? "插件") : (globalThis.__dshTavernT?.("skills.b5f0bfe1") ?? "自建")), h("button", { className: "dsh-tavern-resource-at", disabled: busy, onClick: async () => { if (await askConfirm((globalThis.__dshTavernT?.("skills.7987f17f") ?? "Skill 和它的参考文件都会删除。"), { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("skills.aa494571", { p0: skill.name }) : ("删除 Skill “" + skill.name + "”？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "skill" })) run(async () => { await rpc("deleteSkill", { name: skill.name }, props.sessionId); await refresh(); }); } }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))),
					desktop ? null : h("button", { type: "button", className: "dsh-tavern-question-sub dsh-tavern-skill-description", disabled: busy, onClick: () => openSkill(skill, group) }, skill.description),
					group === "foreground" && typeof skill.defaultEnabled === "boolean" ? h("div", { className: "dsh-tavern-skill-default" },
						h("label", { htmlFor: defaultSwitchId + skill.name }, (globalThis.__dshTavernT?.("skills.55bf5cd8") ?? "新游戏默认开启")),
						h(Switch, { id: defaultSwitchId + skill.name, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("skills.c6ec8d9f", { p0: skill.name }) : (skill.name + "：新游戏默认开启")), checked: skill.defaultEnabled,
							disabled: busy, onChange: enabled => setWritingDefault(skill.name, enabled) })) : null,
					h("details", { className: "dsh-tavern-skill-options" }, h("summary", null, (globalThis.__dshTavernT?.("skills.41392fa3") ?? "调整用途")), h("div", { className: "dsh-tavern-skill-assignments" }, roles.map(([role, label]) => h("label", { key: role }, h("input", { type: "checkbox", checked: skill.agents.includes(role), disabled: busy || skill.agents.length === 1 && skill.agents.includes(role), onChange: event => { const agents = event.target.checked ? skill.agents.concat(role) : skill.agents.filter(value => value !== role); run(async () => { await rpc("assignSkill", { name: skill.name, agents }, props.sessionId); await refresh(); }); } }), label))))
                    )) : h("div", { className: "dsh-tavern-skill-empty" }, (globalThis.__dshTavernT?.("skills.53c2534a") ?? "拖动 Skill 到这里")));
                }), !skills.length ? (busy ? h(PanelLoading, { label: (globalThis.__dshTavernT?.("skills.2cc6d812") ?? "正在读取 Skill…") }) : h(EmptyState, { noun: "Skill" })) : null));
		}
