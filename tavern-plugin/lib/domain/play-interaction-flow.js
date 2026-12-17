/** Candidate and regeneration interaction state, independent of React and the host composer. */
function panelMessageKey(value) { return String(value == null ? "" : value); }
function candidatePanelForRound(panel, sessionId, messageId, running = false) {
    if (running || !panel || panel.sessionId !== sessionId) return null;
    if (panelMessageKey(panel.messageId) !== panelMessageKey(messageId)) return null;
    return panel;
}
function createPlayInteractionFlow({ rpc, coordinationView, coordination, applyBodyResult, reportError,
    candidateErrorText = error => String(error?.message || error || "候选生成未完成"),
    candidateErrorDismissed = () => false, bodyErrorText = error => String(error?.message || error),
    notifyRegenerating = function () {}, timers = globalThis }) {
    function store(normalize = value => value) {
        let value = null;
        const listeners = new Set();
        return Object.freeze({
            getSnapshot: () => value,
            subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
            set(next) { value = normalize(next, value); listeners.forEach(listener => listener(value)); return value; }
        });
    }
    const candidates = store((value, previous) => {
        if (!value) return value;
        const { expandOnReady, ...panel } = value;
        const sameRound = previous && previous.sessionId === panel.sessionId && panelMessageKey(previous.messageId) === panelMessageKey(panel.messageId);
        const sameChoices = sameRound && previous.phase === panel.phase && JSON.stringify(previous.choices) === JSON.stringify(panel.choices);
        const openResult = expandOnReady || (sameRound && previous.phase === "loading" && previous.expandOnReady);
        if (panel.phase === "loading" && openResult) panel.expandOnReady = true;
        panel.expanded ??= sameChoices ? previous.expanded : panel.phase === "error" || (panel.phase === "ready" && openResult === true);
        return panel;
    });
    const guide = store(), regeneration = store();
    const guidanceBySession = new Map(), pendingCandidates = new Map(), pendingBodies = new Map();
    let observedCandidateRound = null;
    function once(pending, key, work) {
        if (pending.has(key)) return pending.get(key);
        const promise = Promise.resolve().then(work).finally(() => { if (pending.get(key) === promise) pending.delete(key); });
        pending.set(key, promise);
        return promise;
    }
		function readyCandidatePanel(sessionId, messageId, candidates) {
			const value = candidates && typeof candidates === "object" ? candidates : {};
			return {
				sessionId: sessionId,
				messageId: messageId,
				phase: "ready",
				choices: Array.isArray(value.choices) ? value.choices : [],
				traceSessionId: String(value.traceSessionId || ""),
				traceMode: value.traceMode === "continuable" ? "continuable" : "one-shot",
				error: ""
			};
		}
		function candidateRequestId() { return "candidate-request-" + Date.now() + "-" + Math.random().toString(36).slice(2); }
		async function sendCandidateTask(sessionId, messageId, guidance) {
			const requestId = candidateRequestId();
			let lastError = null;
			for (let attempt = 0; attempt < 3; attempt += 1) {
				const controller = new AbortController();
				const timer = timers.setTimeout(function () { controller.abort(); }, 2000);
				try {
					const result = await rpc("submitTask", { kind: "candidate", requestId: requestId, messageId: messageId, guidance: guidance || "" }, sessionId, { signal: controller.signal });
					const view = coordinationView(result, sessionId);
					coordination.setView(sessionId, view);
					return view.task;
				} catch (error) {
					lastError = error;
					const message = String(error && error.message || "");
					if (!(error && error.name === "AbortError") && !/failed to fetch|networkerror|signal timed out/i.test(message)) throw error;
				} finally { timers.clearTimeout(timer); }
				await new Promise(function (resolve) { timers.setTimeout(resolve, 250); });
			}
			coordination.invalidate(sessionId);
			throw lastError || new Error("持久任务提交失败");
		}

    function submitCandidateTask(sessionId, messageId, guidance) {
        return once(pendingCandidates, JSON.stringify([sessionId, messageId, guidance || ""]), () => sendCandidateTask(sessionId, messageId, guidance));
    }
    // 前台生成把候选项写在正文自己身上（chat.candidates），没有任务把结果送到页面，
    // 所以落地后要按这一轮的消息读一次，否则「写完即显示」只在生成的那一页成立。
    // 存档和页面使用不同的投影消息 ID 时，由服务端核对它们是否属于同一轮。
    async function loadSavedCandidates(sessionId, messageId, observation, signal) {
        const key = panelMessageKey(messageId);
        const shown = panel => panel && panel.sessionId === sessionId && panelMessageKey(panel.messageId) === key && panel.phase !== "error";
        const current = candidates.getSnapshot();
        if (shown(current)) return current;
        if (observation.loaded) return null;
        let result = null;
        try { result = await rpc("getChoices", { sessionId, messageId: key, latest: true }, sessionId, { signal }); }
        catch (error) {
            if (!signal?.aborted) console.warn("[dsh-tavern] 读取前台候选项失败", error);
            return null;
        }
        if (signal?.aborted || observedCandidateRound !== observation) return null;
        const saved = result && result.candidates;
        if (!saved || !Array.isArray(saved.choices) || saved.choices.length === 0) return null;
        // The player may have started a task or dismissed a failure while this read ran.
        if (shown(candidates.getSnapshot())) return candidates.getSnapshot();
        observation.loaded = true;
        return candidates.set(readyCandidatePanel(sessionId, messageId, saved));
    }
    // The reply id can change during streaming, before the save replaces
    // its candidates. All presenters wait for the foreground to finish.
    function syncCandidateRound({ sessionId, messageId, running, task }, signal) {
        if (!sessionId || signal?.aborted) return null;
        const panel = candidates.getSnapshot();
        if (panel?.sessionId === sessionId && !candidatePanelForRound(panel, sessionId, messageId, running)) candidates.set(null);
        const form = guide.getSnapshot();
        if (form?.sessionId === sessionId && !candidatePanelForRound(form, sessionId, messageId, running)) guide.set(null);
        const roundKey = JSON.stringify([sessionId, panelMessageKey(messageId)]);
        const taskKey = task ? String(task.taskId || "") + ":" + String(task.version || 0) + ":" + String(task.status || "") : "";
        const observationKey = JSON.stringify([roundKey, running, taskKey]);
        if (observedCandidateRound?.observationKey !== observationKey) {
            observedCandidateRound = {
                roundKey, observationKey,
                projectedTaskKey: observedCandidateRound?.roundKey === roundKey ? observedCandidateRound.projectedTaskKey : ""
            };
        }
        if (running) return null;
        if (!task) return loadSavedCandidates(sessionId, messageId, observedCandidateRound, signal);
        if (observedCandidateRound.projectedTaskKey === taskKey) return candidatePanelForRound(candidates.getSnapshot(), sessionId, messageId);
        observedCandidateRound.projectedTaskKey = taskKey;
        if (task.busy) return candidates.set({ sessionId, messageId, phase: "loading", choices: [], error: "" });
        if (task.status === "succeeded" && task.result?.candidates) {
            if (candidatePanelForRound(guide.getSnapshot(), sessionId, messageId)) guide.set(null);
            return candidates.set(readyCandidatePanel(sessionId, messageId, task.result.candidates));
        }
        if (task.status === "cancelled") {
            if (candidatePanelForRound(candidates.getSnapshot(), sessionId, messageId)) candidates.set(null);
            return null;
        }
        if (task.terminal && !candidateErrorDismissed(taskKey)) {
            return candidates.set({ sessionId, messageId, phase: "error", choices: [], taskKey, error: candidateErrorText(task.error) });
        }
        return null;
    }
    async function generateCandidates(sessionId, messageId, { expandOnReady = false } = {}) {
        const active = candidates.getSnapshot();
        if (active && active.sessionId === sessionId && active.messageId === messageId && active.phase === "loading") return null;
        const loading = candidates.set({ sessionId, messageId, phase: "loading", choices: [], error: "", expandOnReady });
        try { return await submitCandidateTask(sessionId, messageId, ""); }
        catch (error) {
            reportError("候选项生成", error);
            if (candidates.getSnapshot() === loading) candidates.set({ ...loading, phase: "error", error: candidateErrorText(error) });
            return null;
        } finally {
            coordination.invalidate(sessionId);
        }
    }
    async function regenerateCandidates(panel, guidance) {
        if (!panel || guide.getSnapshot() !== panel || panel.phase === "loading") return;
        const loading = guide.set({ ...panel, phase: "loading", error: "" });
        const candidate = candidates.set({ sessionId: panel.sessionId, messageId: panel.messageId, phase: "loading", choices: [], error: "", expandOnReady: true });
        try {
            await submitCandidateTask(panel.sessionId, panel.messageId, String(guidance || "").trim());
            if (guide.getSnapshot() === loading) guide.set(null);
        } catch (error) {
            reportError("候选项重新生成", error);
            if (guide.getSnapshot() === loading) guide.set({ ...panel, phase: "input", error: String(error?.message || error) });
            if (candidates.getSnapshot() === candidate) candidates.set({ ...candidate, phase: "error", error: String(error?.message || error) });
        } finally {
            coordination.invalidate(panel.sessionId);
        }
    }
    function cancelGuide(panel) {
        if (guide.getSnapshot() !== panel) return;
        guide.set(null);
        if (panel.previous) candidates.set(panel.previous);
    }
    async function regenerateBody(panel, guidance) {
        if (!panel || regeneration.getSnapshot() !== panel || pendingBodies.has(panel.sessionId)) return;
        const text = String(guidance || "").trim();
        if (text) guidanceBySession.set(panel.sessionId, text); else guidanceBySession.delete(panel.sessionId);
        const loading = regeneration.set({ ...panel, phase: "loading", error: "", rewrite: text !== "" });
        const candidate = candidates.getSnapshot();
        return once(pendingBodies, panel.sessionId, async () => {
            // The page cannot see the save's busy marker until something refreshes it, and
            // the request itself runs for as long as the model takes. Tell the page the
            // replacement started, so it can take the old reply down right away.
            notifyRegenerating(panel.sessionId, true);
            let sessionRunning = false;
            let aborted = false;
            let failed = false;
            try {
                const result = await rpc("regenBody", { guidance: text }, panel.sessionId);
                sessionRunning = Boolean(result?.sessionRunning);
                aborted = Boolean(result?.view?.aborted);
                applyBodyResult(panel.sessionId, result.view, panel.tail);
                if (!result?.view?.aborted && candidates.getSnapshot() === candidate) candidates.set(null);
                if (regeneration.getSnapshot() === loading) regeneration.set(null);
            } catch (error) {
                failed = true;
                reportError("正文重新生成", error);
                if (regeneration.getSnapshot() === loading) regeneration.set({ ...panel, phase: "error", error: bodyErrorText(error) });
            } finally {
                notifyRegenerating(panel.sessionId, false, { sessionRunning, aborted, failed });
                coordination.invalidate(panel.sessionId);
            }
        });
    }
    // A body regeneration asked for without the guidance panel (the send key's long press,
    // and the stage's regenerate): same request and projections as regenerateBody, but no
    // panel state, so nothing opens and the composer keeps its own feedback.
    function submitBodyRegeneration(sessionId, options, guidance) {
        const tail = options && options.tail ? options.tail : null;
        // fresh: this request samples the round again, skipping the "the body was
        // edited, carry it as the draft" rule. The send key's long press asks for
        // exactly that; the guidance panel never sets it.
        const fresh = options?.fresh === true;
        const text = String(guidance || "").trim();
        if (text) guidanceBySession.set(sessionId, text); else guidanceBySession.delete(sessionId);
        // A replay shares the in-flight model request, but must still produce immediate feedback;
        // otherwise every long press during a slow generation looks as if it did nothing.
        if (pendingBodies.has(sessionId)) reportError("正文重新生成", Object.assign(new Error("正文正在重新生成，请等待完成"), { code: "regen-busy" }));
        return once(pendingBodies, sessionId, async () => {
            const candidate = candidates.getSnapshot();
            notifyRegenerating(sessionId, true);
            let sessionRunning = false;
            let aborted = false;
            let failed = false;
            try {
                const payload = { guidance: text };
                if (fresh) payload.fresh = true;
                const result = await rpc("regenBody", payload, sessionId);
                sessionRunning = Boolean(result?.sessionRunning);
                aborted = Boolean(result?.view?.aborted);
                applyBodyResult(sessionId, result.view, tail);
                if (!result?.view?.aborted && candidates.getSnapshot() === candidate) candidates.set(null);
                return result;
            } catch (error) {
                failed = true;
                reportError("正文重新生成", error);
                throw error;
            } finally {
                notifyRegenerating(sessionId, false, { sessionRunning, aborted, failed });
                coordination.invalidate(sessionId);
            }
        });
    }
    return Object.freeze({ candidates, guide, regeneration, syncCandidateRound, generateCandidates, submitCandidateTask,
        regenerateCandidates, cancelGuide, regenerateBody, submitBodyRegeneration,
        guidance: sessionId => guidanceBySession.get(sessionId) || "" });
}
export { createPlayInteractionFlow, candidatePanelForRound };
