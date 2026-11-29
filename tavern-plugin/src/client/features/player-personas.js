function PlayerPersonaBindings({ persona, library, busy, change, confirm }) {
    const h = React.createElement;
    const [cards, setCards] = React.useState(null);
    const [error, setError] = React.useState("");
    const [attempt, setAttempt] = React.useState(0);
    React.useEffect(() => {
        let active = true;
        rpc("listCards").then(result => { if (active) setCards(result.cards); },
            err => { if (active) setError(String(err.message || err)); });
        return () => { active = false; };
    }, [attempt]);
    const bound = Object.entries(library.cardDefaults).flatMap(([path, id]) => id === persona.id ? [path] : []);
    const names = new Map((cards || []).map(card => [card.path, card.name || card.path]));
    const choices = (cards || []).filter(card => !card.readError && library.cardDefaults[card.path] !== persona.id).map(card => {
        const assigned = library.items.find(item => item.id === library.cardDefaults[card.path]);
        return { value: card.path, name: card.name || card.path, note: assigned ? "已绑定 " + assigned.name : "" };
    });
    async function bind(cardPath) {
        const old = library.items.find(item => item.id === library.cardDefaults[cardPath]);
        if (old && !await confirm("「" + names.get(cardPath) + "」当前使用「" + old.name + "」。换为「" + persona.name + "」？",
            { title: "更换人物卡的默认人设", confirmText: "更换" })) return;
        await change("bind", { cardPath, id: persona.id });
    }
    return h(packUi.StageSection, { title: "人物卡", meta: bound.length, foldKey: "player-personas:cards",
        help: "绑定后，这些人物卡的新对局优先使用此人设。每张卡可绑定一套。已有对局在本局设置中更换称呼。" },
        bound.length ? h("ul", { className: "dsh-wbd-cards", "aria-label": "已绑定的人物卡" }, bound.map(path => {
            const name = names.get(path) || path.split("/").pop().replace(/\.[^.]+$/, "");
            return h("li", { key: path, className: "dsh-wbd-card" },
                h("span", { className: "dsh-wbd-card-link" }, h(packUi.Glyph, { name: "card" }), h("span", { className: "dsh-wbd-card-name" }, name)),
                h(packUi.IconButton, { icon: "close", label: "解绑「" + name + "」", disabled: busy, onClick: () => change("unbind", { cardPath: path, id: persona.id }) }));
        })) : null,
        error ? h(packUi.HintLine, { text: error, action: "重新读取", onAction: () => { setError(""); setAttempt(attempt + 1); } }) :
            h(WorldBookAddMenu, { label: "绑定人物卡", noun: "人物卡", choices, loading: cards === null,
                disabled: busy, onOpen: () => {}, onPick: bind }));
}

function PlayerPersonaTab(props) {
    const h = React.createElement;
    const confirm = useTavernConfirm();
    const [library, setLibrary] = React.useState(null);
    const [draft, setDraft] = React.useState(null);
    const [query, setQuery] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState("");
    const [error, setError] = React.useState("");
    const [attempt, setAttempt] = React.useState(0);
    const createRequested = props.tab?.meta?.createPersona === true;
    React.useEffect(() => {
        let pending = true;
        const refresh = event => { pending = false; setLibrary(event.detail); };
        window.addEventListener("dsh-tavern-player-personas", refresh);
        rpc("getPlayerPersonas").then(({ playerPersonas }) => {
            if (pending) setLibrary(playerPersonas);
        }, err => { if (pending) setError(String(err.message || err)); });
        return () => { pending = false; window.removeEventListener("dsh-tavern-player-personas", refresh); };
    }, [attempt]);
    React.useEffect(() => {
        if (!createRequested) return;
        setDraft(current => current && !current.id ? current : { name: "", description: "" });
        setNotice("");
        props.clearNavigation();
    }, [createRequested]);
    async function change(action, values) {
        setBusy(true); setNotice(""); setError("");
        try {
            const { playerPersonas } = await rpc("managePlayerPersona", { action, ...values });
            setLibrary(playerPersonas);
            if (action === "save") setDraft(playerPersonas.items.find(item => item.id === values.id) || playerPersonas.items.at(-1));
            if (action === "delete") setDraft(null);
            setNotice(action === "delete" ? "已删除" : "已保存");
            window.dispatchEvent(new CustomEvent("dsh-tavern-player-personas", { detail: playerPersonas }));
        } catch (err) { setError(String(err.message || err)); }
        finally { setBusy(false); }
    }
    const saved = library?.items.find(item => item.id === draft?.id);
    const builtin = saved?.builtin === true;
    const dirty = draft && (!saved || draft.name !== saved.name || draft.description !== saved.description);
    function edit(next) {
        setDraft(next); setNotice(""); setError("");
    }
    async function back() {
        if (busy) return;
        if (dirty && (saved || draft.name.trim() || draft.description.trim()) &&
            !await confirm("返回列表会丢弃这次修改。", { title: "放弃未保存的修改？", confirmText: "放弃修改" })) return;
        edit(null);
    }
    async function remove() {
        if (await confirm("删除后将解除全局默认和人物卡绑定。已有对局仍使用存档中的人设。",
            { title: "删除「" + saved.name + "」？", confirmText: "删除", danger: true })) await change("delete", { id: saved.id });
    }
    const feedback = error ? h("div", { role: "alert" }, h(packUi.HintLine, { text: error, action: library ? undefined : "重新读取",
        onAction: () => { setError(""); setAttempt(attempt + 1); } })) : notice ? h("div", { className: "dsh-tavern-gs-notice", role: "status" }, notice) : null;
    if (draft) return h("section", { className: "fork-tab-scroll dsh-wbd-detail-scroll", "aria-label": "人设管理" },
        h("div", { className: "ap-ui dsh-wbd-detail dsh-tavern-player-personas" },
            h(packUi.SubpageHead, { parent: "人设管理", title: saved?.name || "新建玩家设定", onBack: back }),
            feedback,
            h("form", { className: "dsh-tavern-player-persona-form", onSubmit: event => { event.preventDefault(); if (library && !busy && !builtin && dirty && draft.name.trim()) void change("save", draft); } },
                h("label", null, "名称", h("input", { className: "fork-textarea", value: draft.name, maxLength: 80, required: true, disabled: busy, readOnly: builtin, autoFocus: !draft.id,
                    onChange: event => setDraft({ ...draft, name: event.target.value }) })),
                h("label", null, "设定描述", h(TextArea, { value: draft.description, maxLength: 16000, rows: 4, disabled: busy, readOnly: builtin,
                    placeholder: builtin ? undefined : "例如：{{user}} 是一名旅行医师，曾在 {{char}} 的家乡行医。", onChange: description => setDraft({ ...draft, description }) })),
                !builtin ? h("div", { className: "dsh-tavern-player-persona-actions" },
                    h("button", { type: "submit", className: "dsh-tavern-btn primary", disabled: !library || busy || !dirty || !draft.name.trim() }, "保存设定"),
                    saved ? h("button", { type: "button", className: "dsh-tavern-btn danger", disabled: busy, onClick: remove }, "删除设定") : null) : null),
            saved ? h(packUi.StageSection, { title: "全局", foldKey: "player-personas:global" },
                h(packUi.SwitchRow, { icon: "globe", label: "设为全局默认", checked: library.defaultId === saved.id, disabled: busy || builtin && library.defaultId === saved.id,
                    help: "人物卡没有单独绑定时，新对局使用这套人设。全局默认只能选一套。",
                    onChange: value => change("default", { id: value ? saved.id : "" }) })) : null,
            saved ? h(PlayerPersonaBindings, { persona: saved, library, busy, change, confirm }) : null));
    const items = library?.items || [];
    const needle = query.trim().toLocaleLowerCase();
    const shown = items.filter(item => item.name.toLocaleLowerCase().includes(needle));
    const bindingCounts = new Map();
    for (const id of Object.values(library?.cardDefaults || {})) bindingCounts.set(id, (bindingCounts.get(id) || 0) + 1);
    return h("section", { className: "fork-tab-scroll dsh-tavern-wblib", "aria-label": "人设管理" }, h("div", { className: "ap-ui ap-library" },
        h("header", { className: "ap-head" }, h("h2", null, "人设管理")),
        h("div", { className: "ap-pack-toolbar" },
            h(packUi.PackSearchBox, { label: "搜索人设", placeholder: "搜索人设", value: query, onChange: setQuery }),
            h("button", { type: "button", className: "dsh-tavern-btn", disabled: !library || busy,
                onClick: () => edit({ name: "", description: "" }) }, "新建玩家设定")),
        feedback,
        !library ? (!error ? h(PanelLoading, { shape: "rows", label: "正在读取玩家设定…" }) : null) :
            !items.length ? h(EmptyState, { noun: "玩家设定" }) :
            !shown.length ? h(EmptyState, { query, onClear: () => setQuery("") }) :
            h("ul", { className: "ap-pack-list dsh-tavern-wblib-list", "aria-label": "玩家设定" }, shown.map(item => {
                const count = bindingCounts.get(item.id) || 0;
                return h("li", { key: item.id, className: "ap-pack-row dsh-tavern-wblib-row is-openable", onClick: () => edit(item) },
                    h("span", { className: "ap-pack-title" },
                        h("button", { type: "button", className: "ap-pack-name", "aria-label": "打开 " + item.name,
                            onClick: event => { event.stopPropagation(); edit(item); } }, item.name)),
                    item.id === library.defaultId ? h("span", { className: "dsh-tavern-wblib-where" }, "全局默认") : null,
                    count ? h("span", { className: "dsh-tavern-wblib-count" }, "绑定 " + count + " 张人物卡") : null);
            }))));
}
