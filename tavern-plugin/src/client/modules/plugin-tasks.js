        function TavernPluginTasks(props) {
            const h = React.createElement;
            const [tasks, setTasks] = React.useState(null);
            const [starting, setStarting] = React.useState("");
            const [error, setError] = React.useState("");
            const running = Boolean(props.activity?.busy && props.activity.role === "plugin-task");
            const load = React.useCallback(async function () {
                try { setTasks((await rpc("listGamePlugins", {}, props.sessionId)).plugins?.tasks || null); }
                catch (_) { /* The game's own controls stay usable. */ }
            }, [props.sessionId]);
            React.useEffect(function () { void load(); }, [load, running]);
            React.useEffect(function () {
                if (!running) return;
                const refresh = () => { liveTavernView.invalidate(props.sessionId); void load(); };
                const stopWatch = watchTavernState(props.sessionId, refresh);
                const stopPoll = pollTaskWhile(refresh);
                return () => { stopWatch(); stopPoll(); };
            }, [props.sessionId, running, load]);
            if (!tasks || !tasks.manual.length) return null;
            async function start(task, input) {
                await rpc("startPluginTask", { key: task.key, input }, props.sessionId);
                liveTavernView.invalidate(props.sessionId);
                await load();
            }
            async function run(task) {
                if (task.input) {
                    await askTavernText({ title: task.title, description: task.input.label, placeholder: task.input.placeholder, allowEmpty: true, maxLength: 4000, confirmLabel: (globalThis.__dshTavernT?.("common.79cc871c") ?? "开始"), onSubmit: input => start(task, input) });
                    return;
                }
                setStarting(task.key); setError("");
                try { await start(task); }
                catch (err) { setError(String(err.message || err)); }
                finally { setStarting(""); }
            }
            return h("section", { className: "dsh-tavern-status-section" },
                h("div", { className: "dsh-tavern-status-label" }, (globalThis.__dshTavernT?.("common.7ed4de49") ?? "插件任务")),
                tasks.running ? h("div", { className: "dsh-tavern-status-empty", role: "status" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("playControls.fee335a9", { p0: tasks.running.title, p1: tasks.running.plugin }) : ("正在运行：" + tasks.running.title + "（插件 " + tasks.running.plugin + "）"))) : null,
                h("div", { className: "dsh-tavern-plugin-tasks" }, tasks.manual.map(task => h("button", { key: task.key, type: "button", className: "dsh-tavern-btn",
                    title: task.description || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.0e3f7d35", { p0: task.plugin }) : ("插件 " + task.plugin)), disabled: props.busy || running || Boolean(starting), onClick: () => void run(task) }, starting === task.key ? (globalThis.__dshTavernT?.("playControls.9374250c") ?? "启动中…") : task.title))),
                error ? h("div", { className: "dsh-card-error", role: "alert" }, error) : null);
        }
