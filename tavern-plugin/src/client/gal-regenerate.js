// included inside play-controls to share body regeneration and its projections.
// Resolves to what was started (the candidate task for 选项), which galStopRegeneration may need.
async function galSubmitRegeneration(sessionId, turn, target, guidance, messageId) {
    const text = String(guidance || "").trim();
    let started = null;
    // 提交后服务端才写 regenInProgress；视图没读到之前正文被标记遮住，靠它自己重读。
    // 只有正文重生成占前台对话轮次，其它后台目标不切换发送键。
    const foreground = target === "body";
    notifyRegenerating(sessionId, true, { foreground });
    try {
        if (target === "body") await submitBodyRegeneration(sessionId, { tail: null }, text);
        else if (target === "mvu") await rpc("retryMvuSettlement", { turn, guidance: text }, sessionId);
        else if (target === "director") await rpc("retryStageDirection", { turn, guidance: text }, sessionId);
        else if (target === "choices") started = await submitCandidateTask(sessionId, messageId, text);
    } finally {
        // 正文落盘、被停止、报错都是这一轮的收尾：视图、协调状态和故事列表一起重读。
        // 少读故事这一份时，新正文只写进存档，页面上仍是原来那几行，要刷新才回来。
        notifyRegenerating(sessionId, false, { foreground });
    }
    return started;
}
// the dialog's 停止 goes through the stop each kind of work already
// has, no parallel mechanism. 正文 runs inside the submit: the stage's interrupt (round-history interruptTurn) stops the
// regeneration's run, and the regeneration itself then restores the original round. MVU / 舞台指导 / 选项 only enqueue
// background work, so their stop follows the enqueue: 选项 the text box chip's stopChoices, MVU the menu's 停止后台
// (stopBackground), 舞台指导 that round's director (stopStageDirection; a director is not background work to 停止后台).
async function galStopRegeneration(sessionId, target, started, turn) {
    if (target === "body") { await interruptStageTurn(sessionId); return; }
    try {
        if (target === "choices") {
            if (started && started.taskId) await rpc("stopChoices", { taskId: started.taskId }, sessionId);
            setCandidatePanel(null);
        } else if (target === "director") {
            await rpc("stopStageDirection", { turn }, sessionId);
        } else {
            const current = coordinationView(await rpc("syncSession", { kind: "candidate" }, sessionId), sessionId).activity;
            const activity = current && (current.busy || current.phase === "pending") ? current : null;
            if (activity && activity.operationId) await rpc("stopBackground", { operationId: activity.operationId }, sessionId);
        }
    } catch (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("galRegenerate.1fa3c0a1") ?? "停止重新生成"), error); }
    finally { notifyRegenerating(sessionId, false, { foreground: false }); }
}

async function galSwitchReplyVersion(sessionId, swipeId, version) {
    const result = await rpc("switchReplyVersion", {
        swipeId,
        ...(version && version.turn ? { turn: version.turn } : {}),
        ...(version && version.messageUid ? { messageUid: version.messageUid } : {})
    }, sessionId);
    if (result && result.view && typeof liveTavernView !== "undefined" && liveTavernView && typeof liveTavernView.setView === "function") {
        liveTavernView.setView(sessionId, result.view);
    }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("dsh-tavern-story-mutated", { detail: { sessionId } }));
    liveTavernView.invalidate(sessionId);
    if (typeof tavernStoryInputChanged === "function") tavernStoryInputChanged(window, sessionId);
}

function GalRegenerate(props) {
    const messageId=props.useChat(latestTavernAssistantMessageId);
    const live=useLiveTavernView(props.sessionId,"gal-regen:"+String(messageId||""));
    const replyVersion=live.view&&live.view.latestReplyVersion||null;
    return stageViews ? React.createElement(stageViews.regenerate.Regenerate,{...props,messageId,replyVersion,commands:{submit:galSubmitRegeneration,stop:galStopRegeneration,switchVersion:galSwitchReplyVersion}}) : null;
}
