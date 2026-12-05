// Player-only notebook: never sent to the foreground. The model is used only when
// the player explicitly asks to consolidate the rounds since the last consolidation.
function TavernLedger(props) {
  const askConfirm = useTavernConfirm(props.sessionId);
  const h = React.createElement;
  const ledger = props.ledger || { items: [], npcs: [], scenes: [], itemLog: [], locationPath: [], updatedTurn: null };
  const [open, setOpen] = React.useState(false);
  const task = props.ledgerTask || { status: "idle", consolidatedTurn: 0, pendingRounds: 0 };
  const queued = task.status === "queued";
  const consolidating = task.status === "running" || queued;
  const [tab, setTab] = React.useState("items");
  const [editing, setEditing] = React.useState(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const blocked = busy || props.busy || consolidating;
  React.useEffect(function () {
    if (!consolidating) return;
    const refresh = () => liveTavernView.invalidate(props.sessionId);
    const stopWatch = watchTavernState(props.sessionId, refresh);
    const stopPoll = pollTaskWhile(refresh);
    return () => { stopWatch(); stopPoll(); };
  }, [props.sessionId, consolidating]);
  async function consolidate() {
    if (blocked) return;
    setBusy(true); setError("");
    try { await rpc("consolidateLedger", {}, props.sessionId); liveTavernView.invalidate(props.sessionId); }
    catch (e) { setError(String(e.message || e)); }
    finally { setBusy(false); }
  }
  // A busy 书记 queues the update instead of refusing it.
  const progress = queued ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyLedger.e65303e0", { p0: task.from + 1, p1: task.through }) : ("排队中：书记忙完手上的事就更新第 " + (task.from + 1) + "–" + task.through + " 轮。"))
    : consolidating ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyLedger.ce3ac88d", { p0: task.from + 1, p1: task.through }) : ("正在更新第 " + (task.from + 1) + "–" + task.through + " 轮…"))
    : (task.consolidatedTurn ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyLedger.b46664a2", { p0: task.consolidatedTurn }) : ("已更新至第 " + task.consolidatedTurn + " 轮")) : (globalThis.__dshTavernT?.("storyLedger.23b48ce5") ?? "尚未更新")) + (task.pendingRounds ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyLedger.6e761d62", { p0: task.pendingRounds }) : ("，还有 " + task.pendingRounds + " 轮未更新。")) : (globalThis.__dshTavernT?.("storyLedger.517c2625") ?? "，已是最新。"));
  const labels = { name: (globalThis.__dshTavernT?.("common.1be7ae4f") ?? "名称"), qty: (globalThis.__dshTavernT?.("common.b9ae8931") ?? "数量"), desc: (globalThis.__dshTavernT?.("storyLedger.412f54dc") ?? "描述"), carried: (globalThis.__dshTavernT?.("storyLedger.a155e7cd") ?? "随身携带"), location: (globalThis.__dshTavernT?.("storyLedger.fe837ba6") ?? "所在地"), gender: (globalThis.__dshTavernT?.("common.fe8aa4ef") ?? "性别"), age: (globalThis.__dshTavernT?.("common.28c02ea6") ?? "年龄"), title: (globalThis.__dshTavernT?.("storyLedger.0d0b9589") ?? "身份"), relation: (globalThis.__dshTavernT?.("storyLedger.0879b161") ?? "与玩家的关系"), ties: (globalThis.__dshTavernT?.("storyLedger.62655671") ?? "与其他角色的关系"), personality: (globalThis.__dshTavernT?.("common.492e0da9") ?? "性格"), outfit: (globalThis.__dshTavernT?.("storyLedger.2b26ba91") ?? "当前穿着"), condition: (globalThis.__dshTavernT?.("common.045859e7") ?? "当前状态"), important: (globalThis.__dshTavernT?.("storyLedger.742fc89b") ?? "主要角色"), follow: (globalThis.__dshTavernT?.("storyLedger.a8c0bee6") ?? "随行"), path: (globalThis.__dshTavernT?.("storyLedger.b0a02c6a") ?? "地点路径（用 / 分隔）") };
  const fields = { items: ["name", "qty", "desc", "carried", "location"], npcs: ["name", "title", "relation", "ties", "gender", "age", "desc", "personality", "outfit", "condition", "important", "follow", "location"], scenes: ["path", "desc"] };
  function begin(row) {
    const draft = {};
    fields[tab].forEach(function (key) { draft[key] = key === "path" ? (row?.path || []).join(" / ") : (row?.[key] ?? (["carried", "important", "follow"].includes(key) ? key === "carried" : "")); });
    setEditing({ original: row, draft: draft, expected: JSON.stringify(ledger), kind: tab }); setError("");
  }
  async function submit(delta, expected) {
    if (blocked) return;
    setBusy(true); setError("");
    try {
      const result = await rpc("editLedger", { sessionId: props.sessionId, expected: expected, delta: delta });
      liveTavernView.setView(props.sessionId, result.view);
      setEditing(null);
    } catch (e) { setError(String(e.message || e)); }
    finally { setBusy(false); }
  }
  function save() {
    const e = editing, item = {};
    fields[e.kind].forEach(function (key) {
      const value = e.draft[key];
      if (key === "path") item.path = value.split("/").map(v => v.trim());
      else if (key === "qty") { if (String(value).trim() !== "") item.qty = Number(value); }
      else item[key] = value;
    });
    let ops;
    if (e.original && e.kind === "scenes") {
      ops = { reparent: [{ node: e.original.path, newPath: item.path }], update: [{ path: e.original.path, desc: item.desc }] };
    } else if (e.original && item.name.trim().toLowerCase() !== e.original.name.trim().toLowerCase()) {
      ops = { remove: [e.original.name], add: [item] };
    } else ops = { [e.original ? "update" : "add"]: [item] };
    void submit({ [e.kind]: ops }, e.expected);
  }
  async function remove(row) {
    if (!await askConfirm(tab === "scenes" ? (globalThis.__dshTavernT?.("storyLedger.68a5b17e") ?? "下属地点一起删除。") : (globalThis.__dshTavernT?.("storyLedger.4dd9ac40") ?? "这条记录会从台账移除。"), { title: tab === "scenes" ? (globalThis.__dshTavernT?.("storyLedger.b213d5b4") ?? "删除这个地点？") : (globalThis.__dshTavernT?.("storyLedger.6ab2e3d5") ?? "删除这条台账记录？"), confirmText: (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"), danger: true, hide: "story-ledger" })) return;
    void submit({ [tab]: { remove: [tab === "scenes" ? row.path : row.name] } }, JSON.stringify(ledger));
  }
  function actions(row) { return h("span", { className: "dsh-ledger-actions" },
    h("button", { type: "button", disabled: blocked, onClick: () => begin(row), "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.99341213", { p0: row.name || row.path.join(" / ") }) : ("编辑" + (row.name || row.path.join(" / ")))) }, (globalThis.__dshTavernT?.("common.a7f814c0") ?? "编辑")),
    h("button", { type: "button", disabled: blocked, onClick: () => remove(row), "aria-label": (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyLedger.fe1f7776", { p0: row.name || row.path.join(" / ") }) : ("删除" + (row.name || row.path.join(" / ")))) }, (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"))); }
  function card(row, group) {
    const subtitle = tab === "items" ? (row.carried === false ? (globalThis.__dshTavernT?.("storyLedger.ebde2e82") ?? "寄存：") + (row.location || (globalThis.__dshTavernT?.("storyLedger.044e9cf3") ?? "地点不明")) : (globalThis.__dshTavernT?.("storyLedger.603ecd6b") ?? "随身")) : (row.follow ? (globalThis.__dshTavernT?.("storyLedger.a8c0bee6") ?? "随行") : row.location || (globalThis.__dshTavernT?.("storyLedger.e7dc288c") ?? "所在地不明"));
    return h("article", { key: row.name, className: "dsh-ledger-card" },
      h("div", { className: "dsh-ledger-card-head" }, h("strong", null, row.name + (tab === "items" && typeof row.qty === "number" ? " ×" + row.qty : "")), actions(row)),
      h("small", null, subtitle),
      (tab === "items" ? ["desc"] : group === "不在场" ? ["title", "relation"] : ["title", "relation", "ties", "outfit", "condition", "desc", "personality"]).map(function (key) {
        return row[key] ? h("p", { key: key }, h("span", { className: "dsh-ledger-field-label" }, labels[key] + "："), row[key]) : null;
      }));
  }
  function npcGroup(row) {
    if (row.important) return (globalThis.__dshTavernT?.("storyLedger.742fc89b") ?? "主要角色");
    if (row.follow || (row.location && row.location === ledger.location)) return (globalThis.__dshTavernT?.("storyLedger.ee6435b2") ?? "在场");
    const route = ledger.locationPath || [];
    if (row.location && route.at(-1) === row.location) return (globalThis.__dshTavernT?.("storyLedger.ee6435b2") ?? "在场");
    if (row.location && route.slice(0, -1).includes(row.location)) return (globalThis.__dshTavernT?.("storyLedger.40ef9b7e") ?? "同区域");
    return (globalThis.__dshTavernT?.("storyLedger.1be2bfa3") ?? "不在场");
  }
  function sceneTree(prefix) {
    const children = new Map();
    ledger.scenes.forEach(function (row) {
      if (row.path.length <= prefix.length || !prefix.every((p, i) => p === row.path[i])) return;
      const name = row.path[prefix.length];
      if (!children.has(name)) children.set(name, [...prefix, name]);
    });
    return Array.from(children, function ([name, path]) {
      const row = ledger.scenes.find(r => JSON.stringify(r.path) === JSON.stringify(path));
      const current = JSON.stringify(ledger.locationPath) === JSON.stringify(path);
      const items = ledger.items.filter(r => r.carried === false && (r.location === name || r.location === path.join(" / ")));
      return h("details", { key: name, open: true, className: "dsh-ledger-scene" },
        h("summary", null, name, current ? h("small", null, (globalThis.__dshTavernT?.("storyLedger.e42f9ce8") ?? " · 所在")) : null),
        row ? h("div", { className: "dsh-ledger-scene-content" }, h("p", null, row.desc), actions(row)) : null,
        items.length ? h("small", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyLedger.3861c222", { p0: items.map(i => i.name + (i.qty === undefined ? "" : " ×" + i.qty)).join("、") }) : ("寄存：" + items.map(i => i.name + (i.qty === undefined ? "" : " ×" + i.qty)).join("、")))) : null,
        sceneTree(path));
    });
  }
  return h("section", { className: "dsh-tavern-status-section dsh-ledger", "aria-label": (globalThis.__dshTavernT?.("storyLedger.f59337c9") ?? "游玩台账") },
    // The update button stays reachable while the notebook is collapsed.
    h("div", { className: "dsh-tavern-character-design-head" },
      h("button", { type: "button", className: "dsh-ledger-toggle", "aria-expanded": open, onClick: () => setOpen(!open) }, (globalThis.__dshTavernT?.("storyLedger.f59337c9") ?? "游玩台账"), h("span", null, open ? (globalThis.__dshTavernT?.("common.5d581564") ?? "收起") : (globalThis.__dshTavernT?.("common.f7acefd2") ?? "查看"))),
      h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || props.foregroundRunning || consolidating || !task.pendingRounds, onClick: consolidate }, queued ? (globalThis.__dshTavernT?.("storyLedger.f62e202e") ?? "排队中…") : consolidating ? (globalThis.__dshTavernT?.("storyLedger.711389be") ?? "更新中…") : (globalThis.__dshTavernT?.("storyLedger.aeb99ab9") ?? "更新游玩台账"))),
    h("p", { className: "dsh-tavern-status-empty", role: "status" }, progress),
    task.status === "failed" && task.error ? h("div", { className: "dsh-card-error", role: "alert" }, task.error) : null,
    open ? h("div", null,
      h("p", { className: "dsh-tavern-status-empty" }, (globalThis.__dshTavernT?.("storyLedger.ef75a358") ?? "玩家备忘录。平时不更新；点“更新游玩台账”时才调用后台模型，整理上次之后的新剧情。每次整理后，下一轮正文会参考一次台账，核对物品、人物和地点。")),
      ledger.location ? h("p", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("storyLedger.58a01536", { p0: ledger.location }) : ("当前地点：" + ledger.location))) : null,
      h("div", { className: "dsh-ledger-tabs", role: "tablist", "aria-label": (globalThis.__dshTavernT?.("storyLedger.561e0bc7") ?? "台账分类") }, [["items", (globalThis.__dshTavernT?.("common.5c2475c0") ?? "物品")], ["npcs", (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色")], ["scenes", (globalThis.__dshTavernT?.("storyLedger.e9e0a3f4") ?? "地点")]].map(function ([id, label]) {
        return h("button", { key: id, type: "button", role: "tab", "aria-selected": tab === id, onClick: () => { setTab(id); setEditing(null); setError(""); } }, label, h("span", { className: "dsh-ledger-count" }, ledger[id].length));
      })),
      h("button", { type: "button", className: "dsh-ledger-add", disabled: blocked, onClick: () => begin(null) }, (globalThis.__dshTavernT?.("storyLedger.da1498d4") ?? "＋ 添加记录")),
      error ? h("p", { className: "dsh-card-error", role: "alert" }, error) : null,
      editing ? h("form", { className: "dsh-ledger-form", onSubmit: e => { e.preventDefault(); save(); } },
        fields[editing.kind].map(function (key) {
          const bool = ["carried", "important", "follow"].includes(key);
          return h("label", { key: key }, labels[key], h("input", { type: bool ? "checkbox" : key === "qty" ? "number" : "text", min: key === "qty" ? 0 : undefined, disabled: blocked, ...(bool ? { checked: editing.draft[key] } : { value: editing.draft[key] }), onChange: e => setEditing({ ...editing, draft: { ...editing.draft, [key]: bool ? e.target.checked : e.target.value } }) }));
        }),
        h("div", { className: "dsh-ledger-actions" }, h("button", { type: "submit", disabled: blocked }, busy ? (globalThis.__dshTavernT?.("common.6644f061") ?? "保存中…") : (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存")), h("button", { type: "button", disabled: busy, onClick: () => setEditing(null) }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")))) : null,
      !ledger[tab].length ? h(EmptyState, { compact: true, text: (globalThis.__dshTavernT?.("storyLedger.960c2721") ?? "还没有记录") }) : tab === "scenes" ? sceneTree([]) : tab === "npcs" ? [(globalThis.__dshTavernT?.("storyLedger.742fc89b") ?? "主要角色"), (globalThis.__dshTavernT?.("storyLedger.ee6435b2") ?? "在场"), (globalThis.__dshTavernT?.("storyLedger.40ef9b7e") ?? "同区域"), (globalThis.__dshTavernT?.("storyLedger.1be2bfa3") ?? "不在场")].map(function (group) {
        const rows = ledger.npcs.filter(n => npcGroup(n) === group);
        return rows.length ? h("div", { key: group }, h("h4", null, group), rows.map(r => card(r, group))) : null;
      }) : ledger.items.map(r => card(r)),
      tab === "items" && ledger.itemLog.length ? h("details", null, h("summary", null, (globalThis.__dshTavernT?.("storyLedger.d29cc621") ?? "近期物品变动")), ledger.itemLog.map(function (entry, i) {
        return h("p", { key: i }, (globalThis.__dshTavernT?.("common.f495347d") ?? "第 ") + entry.turn + (globalThis.__dshTavernT?.("common.d80c1ec5") ?? " 轮 · ") + entry.name + " · " + ({ add: (globalThis.__dshTavernT?.("storyLedger.aab9ff18") ?? "获得"), update: (globalThis.__dshTavernT?.("common.d9db02d0") ?? "更新"), remove: (globalThis.__dshTavernT?.("common.2f752c00") ?? "移除") }[entry.kind]) + (entry.to === undefined ? "" : " → " + entry.to));
      })) : null
    ) : null);
}
