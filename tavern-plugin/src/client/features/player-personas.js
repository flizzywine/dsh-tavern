function PlayerPersonaBindings({ persona, library, busy, change, askConfirm }) {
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
        return { value: card.path, name: card.name || card.path, note: assigned ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("playerPersonas.71b1fff1", { p0: assigned.name }) : ("已绑定 " + assigned.name)) : "" };
    });
    async function bind(cardPath) {
        const old = library.items.find(item => item.id === library.cardDefaults[cardPath]);
        if (old && !await askConfirm((globalThis.__dshTavernT ? globalThis.__dshTavernT("playerPersonas.c90e262a", { p0: names.get(cardPath), p1: old.name, p2: persona.name }) : ("「" + names.get(cardPath) + "」当前使用「" + old.name + "」。换为「" + persona.name + "」？")),
            { title: (globalThis.__dshTavernT?.("playerPersonas.765e7949") ?? "更换人物卡的默认人设"), confirmText: (globalThis.__dshTavernT?.("common.b1a3fede") ?? "更换") })) return;
        await change("bind", { cardPath, id: persona.id });
    }
    return h(packUi.StageSection, { title: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), meta: bound.length, foldKey: "player-personas:cards",
        help: (globalThis.__dshTavernT?.("playerPersonas.28049285") ?? "绑定后，这些人物卡的对局会使用此人设，并将人设名称填入玩家称呼。每张卡可绑定一套。") },
        bound.length ? h("ul", { className: "dsh-wbd-cards", "aria-label": (globalThis.__dshTavernT?.("common.6ca11c45") ?? "已绑定的人物卡") }, bound.map(path => {
            const name = names.get(path) || path.split("/").pop().replace(/\.[^.]+$/, "");
            return h("li", { key: path, className: "dsh-wbd-card" },
                h("span", { className: "dsh-wbd-card-link" }, h(packUi.Glyph, { name: "card" }), h("span", { className: "dsh-wbd-card-name" }, name)),
                h(packUi.IconButton, { icon: "close", label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.385fe7f4", { p0: name }) : ("解绑「" + name + "」")), disabled: busy, onClick: () => change("unbind", { cardPath: path, id: persona.id }) }));
        })) : null,
        error ? h(packUi.HintLine, { text: error, action: (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取"), onAction: () => { setError(""); setAttempt(attempt + 1); } }) :
            h(WorldBookAddMenu, { label: (globalThis.__dshTavernT?.("common.79cd85fb") ?? "绑定人物卡"), noun: (globalThis.__dshTavernT?.("common.c2daf946") ?? "人物卡"), choices, loading: cards === null,
                disabled: busy, onOpen: () => {}, onPick: bind }));
}

function PlayerPersonaTab(props) {
    const Modern = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.PlayerPersonas?.PlayerPersonaTabUi;
    return Modern ? React.createElement(Modern, { ...props, rpc, useTavernConfirm }) : React.createElement(PlayerPersonaTabLegacy, props);
}

function PlayerPersonaTabLegacy({ sessionId, invalidateView }) {
    const h = React.createElement;
    const askConfirm = useTavernConfirm();
    const [library, setLibrary] = React.useState(null);
    const [draft, setDraft] = React.useState(null);
    const [query, setQuery] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState("");
    const [error, setError] = React.useState("");
    const [attempt, setAttempt] = React.useState(0);
    React.useEffect(() => {
        let pending = true;
        rpc("getPlayerPersonas").then(({ playerPersonas }) => {
            if (pending) setLibrary(playerPersonas);
        }, err => { if (pending) setError(String(err.message || err)); });
        return () => { pending = false; };
    }, [attempt]);
    async function change(action, values) {
        setBusy(true); setNotice(""); setError("");
        try {
            const { playerPersonas } = await rpc("managePlayerPersona", { action, ...values }, sessionId);
            setLibrary(playerPersonas);
            if (action === "save") setDraft(playerPersonas.items.find(item => item.id === values.id) || playerPersonas.items.at(-1));
            if (action === "delete") setDraft(null);
            setNotice(action === "delete" ? (globalThis.__dshTavernT?.("common.fb5fe1e2") ?? "已删除") : (globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"));
            if (sessionId) invalidateView(sessionId);
        } catch (err) { setError(String(err.message || err)); }
        finally { setBusy(false); }
    }
    const saved = library?.items.find(item => item.id === draft?.id);
    const dirty = draft && (!saved || draft.name !== saved.name || draft.description !== saved.description);
    function edit(next) {
        setDraft(next); setNotice(""); setError("");
    }
    async function back() {
        if (busy) return;
        if (dirty && (saved || draft.name.trim() || draft.description.trim()) &&
            !await askConfirm((globalThis.__dshTavernT?.("playerPersonas.faa0c1e2") ?? "返回列表会丢弃这次修改。"), { title: (globalThis.__dshTavernT?.("common.a858e8aa") ?? "放弃未保存的修改？"), confirmText: (globalThis.__dshTavernT?.("common.1cead06d") ?? "放弃修改") })) return;
        edit(null);
    }
    async function remove() {
        if (await askConfirm((globalThis.__dshTavernT?.("playerPersonas.4bd1e6c0") ?? "删除后将解除全局默认和人物卡绑定。已有对局仍使用存档中的人设。"),
            { title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8e62576c", { p0: saved.name }) : ("删除「" + saved.name + "」？")), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true })) await change("delete", { id: saved.id });
    }
    const feedback = error ? h("div", { role: "alert" }, h(packUi.HintLine, { text: error, action: library ? undefined : (globalThis.__dshTavernT?.("common.7784972f") ?? "重新读取"),
        onAction: () => { setError(""); setAttempt(attempt + 1); } })) : notice ? h("div", { className: "dsh-tavern-gs-notice", role: "status" }, notice) : null;
    if (draft) return h("section", { className: "fork-tab-scroll dsh-wbd-detail-scroll", "aria-label": (globalThis.__dshTavernT?.("common.3a7693f9") ?? "人设管理") },
        h("div", { className: "ap-ui dsh-wbd-detail dsh-tavern-player-personas" },
            h(packUi.SubpageHead, { parent: (globalThis.__dshTavernT?.("common.3a7693f9") ?? "人设管理"), title: saved?.name || (globalThis.__dshTavernT?.("playerPersonas.fc7deaff") ?? "新建玩家设定"), onBack: back }),
            feedback,
            h("form", { className: "dsh-tavern-player-persona-form", onSubmit: event => { event.preventDefault(); if (library && !busy && dirty && draft.name.trim()) void change("save", draft); } },
                h(InlineField, { kind: "text", label: (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"), live: true, trim: false, value: draft.name, maxLength: 80, disabled: busy, autoEdit: !draft.id,
                    onCommit: name => setDraft({ ...draft, name }) }),
                h("label", null, (globalThis.__dshTavernT?.("playerPersonas.f6e67296") ?? "设定描述"), h(TextArea, { value: draft.description, maxLength: 16000, rows: 4, disabled: busy,
                    placeholder: (globalThis.__dshTavernT?.("playerPersonas.3bde75e0") ?? "例如：{{user}} 是一名旅行医师，曾在 {{char}} 的家乡行医。"), onChange: description => setDraft({ ...draft, description }) })),
                h("div", { className: "dsh-tavern-player-persona-actions" },
                    h("button", { type: "submit", className: "dsh-tavern-btn primary", disabled: !library || busy || !dirty || !draft.name.trim() }, (globalThis.__dshTavernT?.("playerPersonas.392c3093") ?? "保存设定")),
                    saved ? h("button", { type: "button", className: "dsh-tavern-btn danger", disabled: busy, onClick: remove }, (globalThis.__dshTavernT?.("playerPersonas.0f96e336") ?? "删除设定")) : null)),
            saved ? h(packUi.StageSection, { title: (globalThis.__dshTavernT?.("common.a5644f4b") ?? "全局"), foldKey: "player-personas:global" },
                h(packUi.SwitchRow, { icon: "globe", label: (globalThis.__dshTavernT?.("common.c05aa03b") ?? "设为全局默认"), checked: library.defaultId === saved.id, disabled: busy,
                    help: (globalThis.__dshTavernT?.("playerPersonas.a81fbb8b") ?? "人物卡没有单独绑定时，对局会使用这套人设，并将人设名称填入玩家称呼。全局默认只能选一套。"),
                    onChange: value => change("default", { id: value ? saved.id : "" }) })) : null,
            saved ? h(PlayerPersonaBindings, { persona: saved, library, busy, change, askConfirm }) : null));
    const items = library?.items || [];
    const needle = query.trim().toLocaleLowerCase();
    const shown = items.filter(item => item.name.toLocaleLowerCase().includes(needle));
    const bindingCounts = new Map();
    for (const id of Object.values(library?.cardDefaults || {})) bindingCounts.set(id, (bindingCounts.get(id) || 0) + 1);
    return h("section", { className: "fork-tab-scroll dsh-tavern-wblib", "aria-label": (globalThis.__dshTavernT?.("common.3a7693f9") ?? "人设管理") }, h("div", { className: "ap-ui ap-library" },
        h("header", { className: "ap-head" }, h("h2", null, (globalThis.__dshTavernT?.("common.3a7693f9") ?? "人设管理"))),
        h("div", { className: "ap-pack-toolbar" },
            h(packUi.PackSearchBox, { label: (globalThis.__dshTavernT?.("playerPersonas.3c8ef28e") ?? "搜索人设"), placeholder: (globalThis.__dshTavernT?.("playerPersonas.3c8ef28e") ?? "搜索人设"), value: query, onChange: setQuery }),
            h("button", { type: "button", className: "dsh-tavern-btn", disabled: !library || busy,
                onClick: () => edit({ name: "", description: "" }) }, (globalThis.__dshTavernT?.("playerPersonas.fc7deaff") ?? "新建玩家设定"))),
        feedback,
        !library ? (!error ? h(PanelLoading, { shape: "rows", label: (globalThis.__dshTavernT?.("playerPersonas.86480780") ?? "正在读取玩家设定…") }) : null) :
            !items.length ? h(EmptyState, { noun: (globalThis.__dshTavernT?.("playerPersonas.aa30c5ee") ?? "玩家设定") }) :
            !shown.length ? h(EmptyState, { query, onClear: () => setQuery("") }) :
            h("ul", { className: "ap-pack-list dsh-tavern-wblib-list", "aria-label": (globalThis.__dshTavernT?.("playerPersonas.aa30c5ee") ?? "玩家设定") }, shown.map(item => {
                const count = bindingCounts.get(item.id) || 0;
                return h("li", { key: item.id, className: "ap-pack-row dsh-tavern-wblib-row is-openable", onClick: () => edit(item) },
                    h("span", { className: "ap-pack-title" },
                        h("button", { type: "button", className: "ap-pack-name", "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bb6cc13a", { p0: item.name }) : ("打开 " + item.name)),
                            onClick: event => { event.stopPropagation(); edit(item); } }, item.name)),
                    item.id === library.defaultId ? h("span", { className: "dsh-tavern-wblib-where" }, (globalThis.__dshTavernT?.("common.e0523a66") ?? "全局默认")) : null,
                    count ? h("span", { className: "dsh-tavern-wblib-count" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("playerPersonas.8b2c31a2", { p0: count }) : ("绑定 " + count + " 张人物卡"))) : null);
            }))));
}
