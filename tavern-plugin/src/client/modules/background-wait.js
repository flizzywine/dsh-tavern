function backgroundWaitMessage(progress, now) {
    if (!progress || now - progress.startedAt < 60000) return "";
    const plugin = progress.plugin ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.75fa7472", { p0: progress.plugin }) : ("插件「" + progress.plugin + "」正在结算。")) : "";
    return plugin + backgroundPhaseMessage(progress, now);
}
function formatBackgroundIdleLimit(idleTimeoutMs) {
    const ms = Number(idleTimeoutMs);
    if (!Number.isFinite(ms) || ms <= 0) return (globalThis.__dshTavernT?.("backgroundWait.8c3a079a") ?? "5 分钟");
    if (ms >= 60000 && ms % 60000 === 0) return (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.121a50a9", { p0: Math.round(ms / 60000) }) : (Math.round(ms / 60000) + " 分钟"));
    return (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.186d77ca", { p0: Math.ceil(ms / 1000) }) : (Math.ceil(ms / 1000) + " 秒"));
}
function backgroundPhaseMessage(progress, now) {
    if (progress.phase === "model") {
        return now - progress.lastProgressAt < 15000
            ? (globalThis.__dshTavernT?.("backgroundWait.6980235f") ?? "模型仍在输出思考、正文或工具参数，后台任务尚未完成。可以继续等待或停止后台；已生成的正文会保留。")
            : (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.6e8e47da", { p0: formatBackgroundIdleLimit(progress.idleTimeoutMs) }) : ("正在等待模型 API 的有效输出。连续 " + formatBackgroundIdleLimit(progress.idleTimeoutMs) + " 没有有效输出会停止并报错；也可以现在停止后台，保留已生成的正文。"));
    }
    return progress.phase === "tool"
        ? (globalThis.__dshTavernT?.("backgroundWait.534da553") ?? "正在执行后台工具或等待人物卡变量处理。若长时间没有完成，可以停止后台；已生成的正文会保留。")
        : (globalThis.__dshTavernT?.("backgroundWait.eb19add6") ?? "正在准备后台请求。若长时间没有完成，可以停止后台；已生成的正文会保留。");
}
function TavernBackgroundWait(props) {
    const [progress, setProgress] = React.useState(null);
    const [now, setNow] = React.useState(Date.now);
    const active = props.activity?.busy || props.activity?.phase === "pending";
    React.useEffect(function () {
        let disposed = false, loading = false;
        setProgress(null);
        if (!active) return;
        async function refresh() {
            setNow(Date.now());
            if (loading) return;
            loading = true;
            try {
                const result = await rpc("getBackgroundProgress", {}, props.sessionId);
                if (!disposed) setProgress(result.progress);
            } catch (_) { /* Existing task status and stop controls remain usable. */ }
            finally { loading = false; }
        }
        void refresh();
        const timer = window.setInterval(refresh, 5000);
        return function () { disposed = true; window.clearInterval(timer); };
    }, [active, props.sessionId, props.activity?.operationId]);
    const message = backgroundWaitMessage(progress || {phase:"preparing",startedAt:props.activity?.updatedAt || now}, now);
    if (!active || !message) return null;
    return React.createElement("div", {className:"dsh-tavern-status-section", role:"status"},
        React.createElement("p", null, message),
        React.createElement(TavernStopBackgroundAction, {sessionId:props.sessionId}));
}
const BACKGROUND_RUN_STATUS = { queued: (globalThis.__dshTavernT?.("backgroundWait.4dcbbcfa") ?? "排队中"), running: (globalThis.__dshTavernT?.("common.59424970") ?? "运行中"), completed: (globalThis.__dshTavernT?.("common.33246f6a") ?? "完成"), discarded: (globalThis.__dshTavernT?.("backgroundWait.93736531") ?? "已作废"), failed: (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败"), cancelled: (globalThis.__dshTavernT?.("common.a5ffdc95") ?? "已取消"), skipped: (globalThis.__dshTavernT?.("backgroundWait.eeff2c14") ?? "跳过（功能没开）") };
function backgroundRunName(run) {
    return run.task === "plugin" ? (globalThis.__dshTavernT?.("backgroundWait.47a061c8") ?? "插件「") + (run.plugin || (globalThis.__dshTavernT?.("common.d9c32a4c") ?? "未知")) + "」" : run.name || run.task;
}
function backgroundRunSeconds(run, now) {
    const from = run.startedAt || run.queuedAt, to = run.endedAt || now;
    return (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.186d77ca", { p0: Math.max(0, Math.round((to - from) / 1000)) }) : (Math.max(0, Math.round((to - from) / 1000)) + " 秒"));
}
function backgroundRunsSummary(runs) {
    const count = status => runs.filter(run => run.status === status).length;
    return [["running", (globalThis.__dshTavernT?.("common.0c3acd44") ?? "运行")], ["queued", (globalThis.__dshTavernT?.("backgroundWait.cfb281f6") ?? "排队")], ["failed", (globalThis.__dshTavernT?.("common.3e3c8068") ?? "失败")]].filter(([status]) => count(status)).map(([status, label]) => label + " " + count(status)).join(" · ");
}
// Every background run of this game since the server started, polled while shown.
function useTavernBackgroundRuns(sessionId) {
    const [runs, setRuns] = React.useState(null);
    const [now, setNow] = React.useState(Date.now);
    const [turns, setTurns] = React.useState([]);
    const [moments, setMoments] = React.useState([]);
    const [catalog, setCatalog] = React.useState([]);
    const [locks, setLocks] = React.useState([]);
    const [members, setMembers] = React.useState([]);
    // The poll schedule reads the newest payload without re-creating the effect.
    const runsRef = React.useRef(null), locksRef = React.useRef([]), activeJobsRef = React.useRef(0);
    const [activeJobs, setActiveJobs] = React.useState(0);
    React.useEffect(function () {
        let disposed = false, loading = false;
        setRuns(null);
        runsRef.current = null;
        locksRef.current = [];
        activeJobsRef.current = 0;
        setActiveJobs(0);
        async function refresh() {
            setNow(Date.now());
            if (loading) return;
            loading = true;
            try {
                const result = await rpc("getBackgroundRuns", {}, sessionId);
                if (disposed) return;
                runsRef.current = Array.isArray(result.runs) ? result.runs : [];
                locksRef.current = Array.isArray(result.locks) ? result.locks : [];
                activeJobsRef.current = Number(result.activeJobs) || 0;
                setActiveJobs(activeJobsRef.current);
                setRuns(Array.isArray(result.runs) ? result.runs : []);
                setTurns(Array.isArray(result.turns) ? result.turns : []);
                setMoments(Array.isArray(result.moments) ? result.moments : []);
                setCatalog(Array.isArray(result.catalog) ? result.catalog : []);
                setLocks(Array.isArray(result.locks) ? result.locks : []);
                setMembers(Array.isArray(result.members) ? result.members : []);
            } catch (_) { /* Diagnostic only; the next poll retries. */ }
            finally { loading = false; }
        }
        // Poll fast only while something is actually moving and the page is
        // visible; an idle panel showing a finished game does not need a
        // rebuild of runs, turns, moments, catalog and members every 2s.
        let timer = 0;
        const schedule = function (delay) {
            window.clearTimeout(timer);
            if (disposed || delay === null) return;
            timer = window.setTimeout(tick, delay);
        };
        const active = function () {
            return (Array.isArray(runsRef.current) && runsRef.current.some(function (run) { return run && (run.status === "running" || run.status === "queued"); }))
                || (Array.isArray(locksRef.current) && locksRef.current.length > 0) || activeJobsRef.current > 0;
        };
        async function tick() {
            if (disposed) return;
            const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
            if (!hidden) await refresh();
            schedule(hidden ? 30000 : active() ? 2000 : 10000);
        }
        void tick();
        return function () { disposed = true; window.clearTimeout(timer); };
    }, [sessionId]);
    return { runs, now, turns, moments, catalog, locks, members, activeJobs };
}
// A plugin's member is shown with its plugin: 插件「npc」·露娜.
function backgroundMemberLabel(member) {
    return member ? (member.plugin ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.cb389ee3", { p0: member.plugin }) : ("插件「" + member.plugin + "」·")) : "") + member.name : "";
}
// One turn's timeline: one row per member (书记, 润色师, plugin members; fresh Agents share
// a row, overlapping runs stacked), time left to right across the panel's width, the
// turn's moments as vertical lines. A member runs one task at a time, so its row is its lock;
// a task turned away by the lock is a ✕ on the row.
function TavernTurnTimeline(props) {
    const h = React.createElement, turn = props.turn, now = props.now;
    const flat = list => list.flatMap(node => [node, ...flat(node.then)]);
    const blocks = flat(turn.moments.flatMap(moment => moment.tasks).concat(turn.others))
        .flatMap(node => node.agents.map(run => ({ ...run, name: node.name, key: node.key + ":" + run.id })));
    const from = turn.at, to = Math.max(from + 1000, ...blocks.map(run => run.endedAt || now), ...turn.moments.map(moment => moment.at), props.until || 0);
    const pct = time => Math.max(0, Math.min(100, (time - from) / (to - from) * 100)) + "%";
    const width = (a, b) => Math.max(0.8, (b - a) / (to - from) * 100) + "%";
    const memberIds = (props.members || []).map(member => member.id);
    const rows = (props.members || []).map(member => ({ key: member.id, label: backgroundMemberLabel(member), runs: blocks.filter(run => run.member === member.id) }));
    // Fresh Agents: each takes the first sub-row free at its start.
    const fresh = [];
    for (const run of blocks.filter(run => !memberIds.includes(run.member)).sort((a, b) => a.queuedAt - b.queuedAt)) {
        const row = fresh.find(item => item.end <= run.queuedAt) || (fresh.push({ end: 0, runs: [] }), fresh[fresh.length - 1]);
        row.runs.push(run); row.end = run.endedAt || now;
    }
    fresh.forEach((row, index) => rows.push({ key: "fresh:" + index, label: index ? "" : (globalThis.__dshTavernT?.("backgroundWait.9f86cbe5") ?? "临时 Agent"), runs: row.runs }));
    if (!fresh.length) rows.push({ key: "fresh", label: (globalThis.__dshTavernT?.("backgroundWait.9f86cbe5") ?? "临时 Agent"), runs: [] });
    const refused = (props.locks || []).filter(item => item.kind === "refused" && item.at >= from && item.at <= to);
    const seconds = Math.round((to - from) / 1000);
    const bar = run => {
        const start = run.startedAt || now, end = run.endedAt || now;
        const title = run.name + " · " + (BACKGROUND_RUN_STATUS[run.status] || run.status) + (run.model ? " · " + run.model : "") +
            "\n" + backgroundClock(run.queuedAt) + (globalThis.__dshTavernT?.("backgroundWait.4eeacf03") ?? " 起，排队 ") + Math.round((start - run.queuedAt) / 1000) + (globalThis.__dshTavernT?.("backgroundWait.09eb0d4c") ?? " 秒，运行 ") + Math.round((end - start) / 1000) + (globalThis.__dshTavernT?.("common.d9ad5055") ?? " 秒") + (run.error ? "\n" + run.error : "");
        return [
            start - run.queuedAt >= 500 ? h("div", { key: run.key + ":wait", className: "dsh-tavern-tl-wait", style: { left: pct(run.queuedAt), width: width(run.queuedAt, start) }, title }) : null,
            run.startedAt ? h("div", { key: run.key, className: "dsh-tavern-tl-bar " + run.status, style: { left: pct(start), width: width(start, end) }, title }, run.name) : null];
    };
    const marks = turn.moments.filter(moment => moment.event !== "turn-started");
    return h("div", { className: "dsh-tavern-tl" },
        h("div", { className: "dsh-tavern-tl-row dsh-tavern-tl-head" },
            h("div", { className: "dsh-tavern-tl-label" }, backgroundClock(from)),
            h("div", { className: "dsh-tavern-tl-track" }, marks.map((moment, index) =>
                h("span", { key: index, className: "dsh-tavern-tl-mark-label" + (index % 2 ? " low" : ""), style: { left: pct(moment.at) }, title: moment.name + " " + backgroundClock(moment.at) }, moment.name)),
                h("span", { className: "dsh-tavern-tl-end" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.b32ef6db", { p0: seconds }) : ("+" + seconds + " 秒"))))),
        rows.map(row => h("div", { key: row.key, className: "dsh-tavern-tl-row" },
            h("div", { className: "dsh-tavern-tl-label", title: row.label }, row.label),
            h("div", { className: "dsh-tavern-tl-track" },
                marks.map((moment, index) => h("i", { key: "m" + index, className: "dsh-tavern-tl-line", style: { left: pct(moment.at) } })),
                row.runs.flatMap(bar),
                refused.filter(item => (item.slot || "background") === row.key).map((item, index) => h("i", { key: "x" + index, className: "dsh-tavern-tl-refused", style: { left: pct(item.at) },
                    title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.296c6063", { p0: item.role, p1: item.holder }) : ("被锁挡回：" + item.role + "（" + item.holder + " 正在跑）")) }, "✕"))))),
        h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("backgroundWait.34c73f5b") ?? "一行一个成员，同一成员一次只跑一个任务；竖线是剧情时刻，斜纹是排队，✕ 是被锁挡回。鼠标停在块上看详情。")));
}
const BACKGROUND_STATUS_MARK = { queued: "…", running: "●", completed: "✓", discarded: "⊘", failed: "✕", cancelled: "⊘", skipped: "–" };
function backgroundClock(time) {
    return new Date(time).toTimeString().slice(0, 8);
}
function backgroundSpan(from, to, now) {
    const seconds = Math.max(0, Math.round(((to || now) - from) / 1000));
    return seconds < 1 ? "" : (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.186d77ca", { p0: seconds }) : (seconds + " 秒"));
}
// One task of a turn: what it is, how it went, the Agent runs it made; click for what it does.
// Under it, the tasks that ran because it finished (任务完成, needs).
function TavernBackgroundTaskNode(props) {
    const h = React.createElement, node = props.node, now = props.now;
    const [open, setOpen] = React.useState(false);
    const memberName = id => backgroundMemberLabel((props.members || []).find(member => member.id === id));
    const info = (props.catalog || []).find(item => item.task === node.task);
    const agent = node.agents[0];
    const facts = node.status === "skipped" ? [(globalThis.__dshTavernT?.("backgroundWait.c1b1114d") ?? "跳过：") + (node.condition ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.b51352ff", { p0: node.condition }) : ("只在" + node.condition + "运行")) : (globalThis.__dshTavernT?.("backgroundWait.b44b6d13") ?? "功能没开"))] : [backgroundSpan((agent && (agent.startedAt || agent.queuedAt)) || node.at, (agent && agent.endedAt) || node.endedAt, now),
        node.agents.map(run => memberName(run.member) || (run.lane === "resident" ? (globalThis.__dshTavernT?.("backgroundWait.1364c5db") ?? "常驻 Agent") : (globalThis.__dshTavernT?.("backgroundWait.9f86cbe5") ?? "临时 Agent"))).join("、"),
        agent && agent.model, agent && agent.startedAt && agent.startedAt - agent.queuedAt >= 1000 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.8b7ae7cf", { p0: Math.round((agent.startedAt - agent.queuedAt) / 1000) }) : ("排队 " + Math.round((agent.startedAt - agent.queuedAt) / 1000) + " 秒")) : ""].filter(Boolean);
    return h("li", { className: "dsh-tavern-run-node " + node.status },
        h("button", { type: "button", className: "dsh-tavern-run-node-head", onClick: () => setOpen(!open), "aria-expanded": open,
            title: BACKGROUND_RUN_STATUS[node.status] || node.status },
            h("span", { className: "dsh-tavern-run-mark" }, BACKGROUND_STATUS_MARK[node.status] || "·"),
            h("span", { className: "dsh-tavern-run-name" }, node.name),
            h("span", { className: "dsh-tavern-run-facts" }, facts.join(" · "))),
        node.error ? h("div", { className: "dsh-tavern-run-error" }, node.error) : null,
        node.status === "discarded" ? h("div", { className: "dsh-tavern-run-note" }, (globalThis.__dshTavernT?.("backgroundWait.a60f5818") ?? "跑完时剧情已变化（回退、重写或编辑），结果没有保存。")) : null,
        open ? h("div", { className: "dsh-tavern-run-detail" },
            info ? [[(globalThis.__dshTavernT?.("backgroundWait.19771c63") ?? "做什么"), info.does], [(globalThis.__dshTavernT?.("backgroundWait.06cfaf3e") ?? "何时启动"), info.trigger], [(globalThis.__dshTavernT?.("backgroundWait.d001fffd") ?? "读"), info.reads], [(globalThis.__dshTavernT?.("backgroundWait.144d2cba") ?? "写"), info.writes], [(globalThis.__dshTavernT?.("backgroundWait.25d23b92") ?? "等待"), info.waits]].filter(([, text]) => text)
                .map(([label, text]) => h("div", { key: label }, h("b", null, label + "："), text)) : node.agents.length ? null : h("div", null, (globalThis.__dshTavernT?.("backgroundWait.7bdfd381") ?? "这一项没有登记在任务目录里（它不调用后台 Agent）。")),
            node.updates?.length ? h("ol", { "aria-label": (globalThis.__dshTavernT?.("backgroundWait.0a7f7b4b") ?? "执行过程") },
                node.updates.map((step, index) => h("li", { key: index }, backgroundClock(step.at) + " · " + step.text))) : null,
            node.agents.map(run => h("div", { key: run.id }, h("b", null, (globalThis.__dshTavernT?.("backgroundWait.7f8cb5cd") ?? "Agent 运行：")),
                (BACKGROUND_RUN_STATUS[run.status] || run.status) + " · " + backgroundClock(run.queuedAt) + (run.error ? " · " + run.error : ""),
                run.agentSessionId && props.openAgent ? h("button", { type: "button", className: "dsh-tavern-run-tl-toggle",
                    onClick: () => props.openAgent(run.agentSessionId) }, (globalThis.__dshTavernT?.("backgroundWait.90c25186") ?? "打开子智能体")) : null))) : null,
        node.then.length ? h("ul", { className: "dsh-tavern-run-then" }, node.then.map(child => h(TavernBackgroundTaskNode, { ...props, key: child.key, node: child }))) : null);
}
// One turn, like one run of a GitHub Actions workflow: its story moments in order, each with
// the tasks it started.
function TavernBackgroundTurn(props) {
    const h = React.createElement, turn = props.turn;
    const count = list => list.reduce((sum, node) => sum + 1 + count(node.then), 0);
    const flat = list => list.flatMap(node => [node, ...flat(node.then)]);
    const nodes = flat(turn.moments.flatMap(moment => moment.tasks).concat(turn.others));
    const busy = nodes.filter(node => node.status === "running" || node.status === "queued").length;
    const failed = nodes.filter(node => node.status === "failed").length;
    const skipped = nodes.filter(node => node.status === "skipped").length;
    const summary = [(globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.120c67ac", { p0: count(nodes.filter(node => !nodes.some(other => other.then.includes(node)))) - skipped }) : (count(nodes.filter(node => !nodes.some(other => other.then.includes(node)))) - skipped + " 项任务")), skipped ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.19ab1c31", { p0: skipped }) : (skipped + " 项跳过")) : "", busy ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.5d5bf555", { p0: busy }) : (busy + " 项进行中")) : "", failed ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.78233e74", { p0: failed }) : (failed + " 项失败")) : ""].filter(Boolean).join(" · ");
    const list = tasks => h("ul", { className: "dsh-tavern-run-tasks" }, tasks.map(node => h(TavernBackgroundTaskNode, { key: node.key, node, now: props.now, catalog: props.catalog, members: props.members, openAgent: props.openAgent })));
    const [timeline, setTimeline] = React.useState(false);
    return h("details", { className: "dsh-tavern-run-turn", open: props.open },
        h("summary", null, h("b", null, turn.turn ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.f42378a0", { p0: turn.turn }) : ("第 " + turn.turn + " 轮")) : (globalThis.__dshTavernT?.("backgroundWait.c371ec78") ?? "更早")), " · " + backgroundClock(turn.at) + " · " + summary),
        h("button", { type: "button", className: "dsh-tavern-run-tl-toggle", onClick: () => setTimeline(!timeline), "aria-expanded": timeline }, timeline ? (globalThis.__dshTavernT?.("backgroundWait.66fba6cc") ?? "收起时序 ▴") : (globalThis.__dshTavernT?.("backgroundWait.0640da68") ?? "时序 ▾")),
        timeline ? h(TavernTurnTimeline, { turn, now: props.now, members: props.members, locks: props.locks }) : null,
        h("ol", { className: "dsh-tavern-run-moments" },
            turn.moments.map((moment, index) => h("li", { key: moment.event + index },
                h("div", { className: "dsh-tavern-run-moment" }, h("span", null, moment.name), h("time", null, backgroundClock(moment.at))),
                moment.tasks.length ? list(moment.tasks) : null)),
            turn.others.length ? h("li", null,
                h("div", { className: "dsh-tavern-run-moment" }, h("span", null, (globalThis.__dshTavernT?.("backgroundWait.7bb69b65") ?? "手动或插件启动"))),
                list(turn.others)) : null));
}
// One task's definition, like a GitHub Actions job: member, what starts it (on, if), its
// other starts, needs, what needs it, what the next turn and cancelling make of it, what it does.
function TavernBackgroundTaskSpec(props) {
    const h = React.createElement, item = props.item, spec = item.spec || {};
    const member = backgroundMemberLabel((props.members || []).find(entry => entry.id === item.member));
    const none = "—";
    const rows = [
        [(globalThis.__dshTavernT?.("backgroundWait.c1ee9f01") ?? "成员"), (member || (item.lane === "resident" ? (globalThis.__dshTavernT?.("backgroundWait.1364c5db") ?? "常驻 Agent") : (globalThis.__dshTavernT?.("backgroundWait.9f86cbe5") ?? "临时 Agent"))) + (item.lane === "resident" ? (globalThis.__dshTavernT?.("backgroundWait.d3d4416c") ?? "（常驻，保留历史）") : (globalThis.__dshTavernT?.("backgroundWait.00c82cf1") ?? "（每次新开）")) + (spec.lock ? (globalThis.__dshTavernT?.("backgroundWait.1f2f5384") ?? "，占锁：同成员的任务一次只跑一个") : "")],
        [(globalThis.__dshTavernT?.("backgroundWait.ebd26da4") ?? "启动"), (spec.on || []).length ? h("ul", null, spec.on.map((start, index) => h("li", { key: index },
            [start.moments.join("、"), start.needs.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.6030f095", { p0: start.needs.join("、") }) : (start.needs.join("、") + " 完成后")) : ""].filter(Boolean).join("，"),
            start.condition ? h("span", { className: "dsh-tavern-task-spec-if" }, "if " + start.condition) : null,
            start.flow ? h("span", { className: "dsh-tavern-task-spec-if" }, (globalThis.__dshTavernT?.("backgroundWait.c3650deb") ?? "流程直接启动")) : null))) : none],
        [(globalThis.__dshTavernT?.("backgroundWait.477e0dd1") ?? "其他入口"), (spec.manual || item.manual || []).length ? h("ul", null, (spec.manual || item.manual).map(text => h("li", { key: text }, text))) : none],
        [(globalThis.__dshTavernT?.("backgroundWait.d6e5de19") ?? "需要"), (spec.needs || []).length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.c2120fa3", { p0: spec.needs.join("、") }) : (spec.needs.join("、") + " 完成")) : none],
        [(globalThis.__dshTavernT?.("backgroundWait.428de360") ?? "被需要"), (spec.neededBy || []).length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.857e3c77", { p0: spec.neededBy.join("、") }) : (spec.neededBy.join("、") + " 等它")) : none],
        [(globalThis.__dshTavernT?.("backgroundWait.74aa2fe4") ?? "下一轮"), spec.blocksNextTurn ? (globalThis.__dshTavernT?.("backgroundWait.451a64f6") ?? "开始前要等它做完") : (globalThis.__dshTavernT?.("backgroundWait.cf8afc9b") ?? "不等它")],
        [(globalThis.__dshTavernT?.("common.89408f6d") ?? "前台"), spec.idleForeground ? (globalThis.__dshTavernT?.("backgroundWait.03330aad") ?? "不在生成正文时才开始") : none],
        [(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"), (spec.cancelOn || []).length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.ca5f66f5", { p0: spec.cancelOn.join("、") }) : (spec.cancelOn.join("、") + " 时")) : none],
        [(globalThis.__dshTavernT?.("backgroundWait.19771c63") ?? "做什么"), item.does],
        [(globalThis.__dshTavernT?.("backgroundWait.d001fffd") ?? "读"), item.reads || none],
        [(globalThis.__dshTavernT?.("backgroundWait.144d2cba") ?? "写"), item.writes || none],
        spec.note ? [(globalThis.__dshTavernT?.("common.e0361480") ?? "备注"), spec.note] : null,
        item.waits && !item.spec ? [(globalThis.__dshTavernT?.("backgroundWait.25d23b92") ?? "等待"), item.waits] : null
    ].filter(Boolean);
    return h("div", { className: "dsh-tavern-task-spec", id: "dsh-tavern-task-spec-" + item.task },
        h("div", { className: "dsh-tavern-task-spec-name" }, (item.plugin ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.fa16c593", { p0: item.plugin }) : ("插件「" + item.plugin + "」")) : "") + item.name, h("code", null, item.task)),
        h("dl", null, rows.flatMap(([label, value]) => [h("dt", { key: label + ":k" }, label), h("dd", { key: label + ":v" }, value)])));
}
// Who does what: each resident member with its tasks and what it does now; fresh Agents
// (one new session per run, may run side by side) last.
function TavernBackgroundMembers(props) {
    const h = React.createElement, catalog = props.catalog || [], runs = props.runs || [];
    const ids = (props.members || []).map(member => member.id);
    const groups = (props.members || []).map(member => ({ key: member.id, name: backgroundMemberLabel(member),
        kind: (globalThis.__dshTavernT?.("backgroundWait.ee1212ca") ?? "常驻，保留历史") + (member.timeline ? (globalThis.__dshTavernT?.("backgroundWait.bdbbd2bf") ?? "，随剧情回退") : ""), tasks: catalog.filter(item => item.member === member.id), runs: runs.filter(run => run.member === member.id) }))
        .concat([{ key: "fresh", name: (globalThis.__dshTavernT?.("backgroundWait.9f86cbe5") ?? "临时 Agent"), kind: (globalThis.__dshTavernT?.("backgroundWait.755f5b00") ?? "每次新开，可同时运行"), tasks: catalog.filter(item => !ids.includes(item.member)), runs: runs.filter(run => !ids.includes(run.member)) }]);
    const now = group => {
        const running = group.runs.filter(run => run.status === "running"), queued = group.runs.filter(run => run.status === "queued");
        return [running.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.e049788b", { p0: running.map(run => run.name || run.task).join("、") }) : ("正在跑：" + running.map(run => run.name || run.task).join("、"))) : "", queued.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.d4f350a5", { p0: queued.length }) : (queued.length + " 个排队")) : ""].filter(Boolean).join("，") || (globalThis.__dshTavernT?.("backgroundWait.837e7a10") ?? "空闲");
    };
    return h("div", { className: "dsh-tavern-members" }, groups.map(group => h("div", { key: group.key, className: "dsh-tavern-member" },
        h("div", { className: "dsh-tavern-member-head" }, h("b", null, group.name), h("span", null, group.kind), h("span", { className: "dsh-tavern-member-now" }, now(group))),
        group.tasks.length ? h("div", { className: "dsh-tavern-member-tasks" }, group.tasks.map(item => h("button", { key: item.task, type: "button", onClick: () => props.openSpec(item.task), title: item.does },
            (item.plugin && !group.name.includes(item.plugin) ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.fa16c593", { p0: item.plugin }) : ("插件「" + item.plugin + "」")) : "") + item.name))) : h(EmptyState, { noun: (globalThis.__dshTavernT?.("backgroundWait.21b7faa5") ?? "登记任务"), compact: true }))));
}
// The 后台任务 sidebar page, for development: per turn, which moment started which task and
// what ran after what; the timeline and the full task list are folded below.
function TavernBackgroundTasksTab(props) {
    const h = React.createElement;
    const { runs, now, turns, moments, catalog, locks, members, activeJobs } = useTavernBackgroundRuns(props.sessionId);
    const active = (runs || []).filter(run => run.status === "queued" || run.status === "running");
    // A task named elsewhere on the page opens its definition under 全部任务.
    const specs = React.useRef(null);
    const openSpec = task => {
        if (specs.current) specs.current.open = true;
        window.requestAnimationFrame(() => document.getElementById("dsh-tavern-task-spec-" + task)?.scrollIntoView({ block: "start", behavior: "smooth" }));
    };
    return h("aside", { className: "dsh-tavern-status dsh-tavern-status-dashboard dsh-tavern-background-tasks" },
        h("div", { className: "dsh-tavern-status-head" },
            h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("common.a69c7932") ?? "后台任务")),
            h("div", { className: "dsh-tavern-status-settle" }, runs === null ? (globalThis.__dshTavernT?.("common.fcabadb2") ?? "正在读取…") : backgroundRunsSummary(runs) || (activeJobs ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.2b513b87", { p0: activeJobs }) : (activeJobs + " 项任务运行中")) : "") || (globalThis.__dshTavernT?.("backgroundWait.837e7a10") ?? "空闲"))),
        h("div", { className: "dsh-tavern-status-body" },
            active.length || activeJobs ? h(TavernStopBackgroundAction, { sessionId: props.sessionId }) : null,
            h("section", { className: "dsh-tavern-status-section" },
                h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("backgroundWait.dff5a7fb") ?? "每轮流程")),
                runs === null ? null : turns.length
                    ? turns.map((turn, index) => h(TavernBackgroundTurn, { key: turn.at, turn, open: index === 0, now, catalog, members, locks, openAgent: props.openAgent }))
                    : h("div", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("backgroundWait.824891e7") ?? "服务启动以来这局还没有玩过。")),
                h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("backgroundWait.741580d2") ?? "✓ 完成　● 运行中　… 排队　✕ 失败　⊘ 取消或作废　– 跳过（功能没开）。缩进的任务在上一项做完后才开始；点任务名看它做什么、等什么。只保留重启服务以来的最近几轮。"))),
            h("section", { className: "dsh-tavern-status-section" },
                h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("backgroundWait.c1ee9f01") ?? "成员")),
                h(TavernBackgroundMembers, { members, catalog, runs: runs || [], openSpec })),
            catalog.length ? h("details", { className: "dsh-tavern-status-section dsh-tavern-run-fold", ref: specs },
                h("summary", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("backgroundWait.8bffff8a", { p0: catalog.length }) : ("全部任务（" + catalog.length + "）"))),
                catalog.map(item => h(TavernBackgroundTaskSpec, { key: item.task, item, members })),
                h("p", { className: "dsh-tavern-settings-desc" }, (globalThis.__dshTavernT?.("backgroundWait.e0313f21") ?? "成员：书记、润色师等是每局常驻的后台 Agent，保留历史；临时 Agent 每次新开，可同时运行。"))) : null));
}
