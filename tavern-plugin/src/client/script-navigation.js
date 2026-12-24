function BoundScriptJoin({ sessionId, cardPath, busy }) {
    const h = React.createElement;
    const [script, setScript] = React.useState(null);
    const [saving, setSaving] = React.useState(false);
    const [error, setError] = React.useState("");
    React.useEffect(() => {
        let revision = 0;
        async function refresh() {
            const request = ++revision;
            const result = await rpc("getScriptInfo", { path: cardPath }, sessionId).catch(() => null);
            if (request === revision) setScript(result?.script?.path ? result.script : null);
        }
        function onData(event) { if (tavernDataChangeAffects(event, ["scripts", "cards"])) refresh(); }
        refresh();
        window.addEventListener("dsh-tavern-data-changed", onData);
        return () => { revision++; window.removeEventListener("dsh-tavern-data-changed", onData); };
    }, [sessionId, cardPath]);
    async function join() {
        setSaving(true); setError("");
        try {
            await rpc("joinBoundScript", { cardPath, scriptPath: script.path }, sessionId);
            liveTavernView.invalidate(sessionId);
        } catch (err) { setError(String(err.message || err)); }
        finally { setSaving(false); }
    }
    if (!script) return null;
    return h("section", { className: "dsh-tavern-status-section dsh-script-nav", "aria-label": (globalThis.__dshTavernT?.("scriptNavigation.ee8a658f") ?? "接入剧本") },
        h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || saving, onClick: join }, saving ? (globalThis.__dshTavernT?.("scriptNavigation.796533ba") ?? "接入中…") : (globalThis.__dshTavernT?.("scriptNavigation.24386e5e") ?? "本局使用剧本")),
        error ? h("p", { role: "alert" }, error) : null);
}

function ScriptNavigation(props) {
    const h = React.createElement;
    const [page, setPage] = React.useState(null);
    const [chunkSizeDraft, setChunkSizeDraft] = React.useState(null);
    const [position, setPosition] = React.useState("");
    const [loading, setLoading] = React.useState(false);
    const [saving, setSaving] = React.useState(false);
    const [notice, setNotice] = React.useState("");
    const [error, setError] = React.useState("");
    const [chunkError, setChunkError] = React.useState("");
    const generation = React.useRef(0);
    const activeSession = React.useRef(null);
    if (activeSession.current?.id !== props.sessionId) activeSession.current = { id: props.sessionId };
    const previousSession = React.useRef(null);
    const savedChunkSize = page?.chunkSize ?? 500;
    const chunkSize = chunkSizeDraft ?? String(savedChunkSize);
    function currentBlock(value) {
        return value?.totalChunks ? String(Math.min(value.totalChunks, value.cursor + 1)) : "";
    }
    async function load(target) {
        const ticket = ++generation.current;
        setLoading(true); setError("");
        try {
            const result = await rpc("browseScript", target === undefined ? {} : { position: target }, props.sessionId);
            if (ticket === generation.current) {
                setPage(result);
                setPosition(value => value.trim() === "" ? currentBlock(result) : value);
            }
        } catch (err) { if (ticket === generation.current) setError(String(err.message || err)); }
        finally { if (ticket === generation.current) setLoading(false); }
    }
    React.useEffect(() => {
        if (previousSession.current !== props.sessionId) {
            setPage(null); setPosition(""); setChunkSizeDraft(null); setChunkError(""); setNotice(""); setSaving(false);
            previousSession.current = props.sessionId;
        }
        load();
        return () => { generation.current++; };
    }, [props.sessionId, props.cursor, props.total, props.chunkSize]);
    async function point(number) {
        if (props.busy || saving || loading || !page) return;
        const session = activeSession.current;
        setSaving(true); setError(""); setNotice("");
        try {
            const result = await rpc("pointScript", { position: number, revision: page.revision, cardPath: page.cardPath, scriptVersion: page.scriptVersion }, props.sessionId);
            if (session !== activeSession.current) return;
            setPage(current => current ? { ...current, cursor: result.cursor } : current);
            setNotice((globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptNavigation.da47919f", { p0: result.cursor + 1 }) : ("下一轮从第 " + (result.cursor + 1) + " 块继续。")));
            liveTavernView.invalidate(props.sessionId);
            setSaving(false);
            await load(number);
        } catch (err) { if (session === activeSession.current) setError(String(err.message || err)); }
        finally { if (session === activeSession.current) setSaving(false); }
    }
    async function saveChunkSize(event) {
        event.preventDefault();
        if (props.busy || saving || loading || !page) return;
        const value = Number(chunkSize);
        if (!Number.isSafeInteger(value) || value < 100 || value > 10000) { setChunkError((globalThis.__dshTavernT?.("scriptNavigation.de800eb5") ?? "请输入 100–10000 的整数")); return; }
        const session = activeSession.current;
        setSaving(true); setChunkError(""); setNotice("");
        try {
            const result = await rpc("setScriptChunkSize", { chunkSize: value, previousChunkSize: savedChunkSize, includePage: true,
                cardPath: page.cardPath, scriptVersion: page.scriptVersion }, props.sessionId);
            if (session !== activeSession.current) return;
            generation.current++;
            setLoading(false);
            setPage(result);
            setChunkSizeDraft(null);
            setPosition(currentBlock(result));
            setNotice((globalThis.__dshTavernT?.("scriptNavigation.3c08601a") ?? "已保存为用户默认值，下一轮生效。"));
            liveTavernView.invalidate(props.sessionId);
        } catch (err) { if (session === activeSession.current) setChunkError(String(err.message || err)); }
        finally { if (session === activeSession.current) setSaving(false); }
    }
    function jump(event) {
        event.preventDefault();
        const value = position.trim() === "" ? currentBlock(page) : position;
        const number = Number(value);
        if (!Number.isSafeInteger(number) || number < 1 || number > (page?.totalChunks || 0)) { setError((globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptNavigation.3c02d23a", { p0: page?.totalChunks || 1 }) : ("请输入 1–" + (page?.totalChunks || 1) + " 的块号"))); return; }
        setPosition(value);
        load(number);
    }
    function preview(text) {
        return String(text || "").replace(/\s+/g, " ").trim();
    }
    const current = page ? page.cursor + 1 : 0;
    const ended = !!page && page.totalChunks > 0 && page.cursor >= page.totalChunks;
    const locked = props.busy || loading || saving;
    const chunkSizeChanged = Number(chunkSize) !== savedChunkSize;
    return h("section", { className: "dsh-tavern-status-section dsh-script-nav", "aria-label": (globalThis.__dshTavernT?.("scriptNavigation.f1bab967") ?? "剧本块列表") },
        h("div", { className: "dsh-script-nav-head" },
            h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("scriptNavigation.ead243e1") ?? "剧本进度")),
            page ? h("span", { className: "dsh-script-nav-count" }, ended ? (globalThis.__dshTavernT?.("scriptNavigation.97abfb54") ?? "剧本已结束") : (globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptNavigation.23f10ef3", { p0: current, p1: page.totalChunks }) : ("第 " + current + " / " + page.totalChunks + " 块"))) : null),
        page && page.totalChunks ? h("div", { className: "dsh-script-nav-progress", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": page.totalChunks, "aria-valuenow": Math.min(page.cursor, page.totalChunks) },
            h("span", { style: { transform: "scaleX(" + Math.max(0, Math.min(1, Math.min(page.cursor, page.totalChunks) / page.totalChunks)) + ")" } })) : null,
        error ? h("p", { role: "alert" }, error) : null,
        notice ? h("p", { role: "status", className: "dsh-script-nav-notice" }, notice) : null,
        props.busy ? h("p", null, (globalThis.__dshTavernT?.("scriptNavigation.e14e4a91") ?? "正在生成，暂时不能更改起点或推进字数。")) : null,
        loading && !page ? h("p", { role: "status" }, (globalThis.__dshTavernT?.("common.f950213a") ?? "读取中…")) : null,
        page ? h("div", { className: "dsh-script-nav-list" },
            page.chunks.map(chunk => {
                const isCurrent = chunk.number === current;
                return h("details", { key: chunk.number, className: "dsh-script-nav-item", "aria-current": isCurrent ? "step" : undefined },
                    h("summary", null,
                        h("span", { className: "dsh-script-nav-number" }, String(chunk.number).padStart(2, "0")),
                        isCurrent ? h("span", { className: "dsh-script-nav-badge" }, (globalThis.__dshTavernT?.("common.25e74dce") ?? "当前")) : null,
                        h("span", { className: "dsh-script-nav-preview" }, preview(chunk.text))),
                    h("div", { className: "dsh-tavern-script-chunk-text" }, chunk.text),
                    isCurrent ? h("p", { className: "dsh-script-nav-here" }, (globalThis.__dshTavernT?.("scriptNavigation.ea1d5b4c") ?? "下一轮从这里继续")) : h("button", { type: "button", className: "dsh-script-nav-choose", disabled: locked, onClick: () => point(chunk.number), "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("scriptNavigation.3bb552a8", { p0: chunk.number }) : ("从第 " + chunk.number + " 块继续")) }, (globalThis.__dshTavernT?.("scriptNavigation.9ae16f6d") ?? "从这里继续")));
            })) : null,
        page ? h("div", { className: "dsh-script-nav-pages" },
            h("button", { type: "button", disabled: loading || saving || page.from <= 1, onClick: () => load(Math.max(1, page.from - 4)) }, (globalThis.__dshTavernT?.("scriptNavigation.5bb9934b") ?? "‹ 上一页")),
            h("form", { className: "dsh-script-nav-jump", onSubmit: jump },
                h("label", null, (globalThis.__dshTavernT?.("scriptNavigation.133a0f41") ?? "跳到第"), h("input", { type: "number", min: 1, max: page.totalChunks || 1, step: 1, "aria-label": (globalThis.__dshTavernT?.("scriptNavigation.c3547f22") ?? "剧本块号"), value: position, disabled: saving,
                    onChange: event => setPosition(event.target.value) }), (globalThis.__dshTavernT?.("scriptNavigation.e44b48e0") ?? "块")),
                h("button", { type: "button", disabled: loading || saving, onClick: () => { setPosition(""); load(); } }, (globalThis.__dshTavernT?.("scriptNavigation.4409b325") ?? "回到当前"))),
            h("button", { type: "button", disabled: loading || saving || page.to >= page.totalChunks, onClick: () => load(Math.min(page.totalChunks, page.to + 4)) }, (globalThis.__dshTavernT?.("scriptNavigation.d0ace162") ?? "下一页 ›"))) : null,
        page ? h("details", { className: "dsh-script-nav-settings" },
            h("summary", null, (globalThis.__dshTavernT?.("scriptNavigation.87b10859") ?? "每轮推进字数：") + savedChunkSize + (chunkSizeChanged ? (globalThis.__dshTavernT?.("scriptNavigation.2ec28260") ?? "（有未保存的修改）") : "")),
            h("form", { className: "dsh-script-nav-toolbar", onSubmit: saveChunkSize },
                h("input", { type: "number", min: 100, max: 10000, step: 1, "aria-label": (globalThis.__dshTavernT?.("scriptNavigation.83b454dc") ?? "每轮推进字数"), value: chunkSize, disabled: locked,
                    onChange: event => { setChunkSizeDraft(event.target.value); setChunkError(""); } }),
                h("button", { type: "submit", disabled: locked || !chunkSizeChanged }, saving ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存"))),
            chunkError ? h("p", { role: "alert" }, chunkError) : null,
            h("p", { className: "dsh-script-nav-hint" }, (globalThis.__dshTavernT?.("scriptNavigation.45a2ade1") ?? "可填 100–10000。保存后当前局下一轮生效，新建剧本会话也会沿用，已读到的位置不变。"))) : null);
}
