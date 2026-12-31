export function createPlayWorkspaceResolver(options) {
	for (const method of ["currentWorkspaceId", "resourceRoot", "createWorkspace"]) {
		if (!options || typeof options[method] !== "function") throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationLifecycle.96df1cb9", { p0: method }) : ("Play Workspace Resolver 缺少 " + method + " adapter")));
	}
	return async function (_request, { allowCreate = true, workspaceId } = {}) {
		const currentWorkspaceId = String(workspaceId !== undefined && workspaceId !== null ? workspaceId : options.currentWorkspaceId() || "");
		const root = await options.resourceRoot(currentWorkspaceId);
		if (root && root.workspaceId) return root.workspaceId;
		if (!allowCreate) return "";
		const created = root && root.path ? await options.createWorkspace({ path: root.path }) : null;
		if (!created || !created.workspaceId) throw new Error((globalThis.__dshTavernT?.("conversationLifecycle.33e3b022") ?? "无法创建 DSH Tavern Workspace"));
		return created.workspaceId;
	};
}

export function createSessionListRecoveryModule(options) {
	for (const method of ["summary", "binding", "refresh", "open"]) {
		if (!options || typeof options[method] !== "function") throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationLifecycle.94b02f1e", { p0: method }) : ("Session List Recovery 缺少 " + method + " adapter")));
	}
	const now = typeof options.now === "function" ? options.now : Date.now;
	const sleep = typeof options.sleep === "function" ? options.sleep : function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); };
	// 宿主的 session.list 是本地调用，正常几毫秒就回；8 秒上限意味着任一环卡住时
	// 用户要实打实等满 8 秒才看到报错。压到 4 秒、阶梯收紧密，卡死时更快暴露，
	// 正常路径也不会被拉长。
	const timeoutMs = Math.max(100, Number(options.timeoutMs || 4000));
	const retryDelays = Array.isArray(options.retryDelays) && options.retryDelays.length ? options.retryDelays : [0, 120, 250, 400, 650, 900, 1200];
	const isUnknownSession = typeof options.isUnknownSession === "function" ? options.isUnknownSession : function (error) {
		return /sessions\.(select|retain): unknown session/i.test(String(error && error.message || error || ""));
	};
	const active = new Map();

	function ready(sessionId) {
		return Boolean(options.summary(sessionId) && options.binding(sessionId));
	}

	async function synchronize(sessionId) {
		const expiresAt = now() + timeoutMs;
		let attempt = 0;
		while (!ready(sessionId) && now() < expiresAt) {
			try { await options.refresh(); }
			catch (error) {
				// An aborted or temporarily failed list request is recoverable here. The
				// deadline still bounds retries when the DSH service is genuinely down.
			}
			if (ready(sessionId)) return;
			const remaining = expiresAt - now();
			if (remaining <= 0) break;
			const delay = Math.max(0, Number(retryDelays[Math.min(attempt, retryDelays.length - 1)]) || 0);
			attempt += 1;
			await sleep(Math.min(delay, remaining));
		}
		if (ready(sessionId)) return;
		// 区分宿主列表没有这一行与行已存在但 binding 尚未就绪。
		const missing = !options.summary(sessionId);
		// The host also leaves out a save whose old log it could not upgrade. That reason
		// matters more than "deleted": deleting the history would throw the save away.
		if (missing && typeof options.explainMissing === "function") {
			let reason = "";
			try { reason = await options.explainMissing(sessionId); } catch (_error) {}
			if (reason) throw new Error(reason);
		}
		throw Object.assign(new Error(missing
			? (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationLifecycle.58f6087b", { p0: sessionId }) : ("DSH 会话 " + sessionId + " 已不在宿主列表中。若刚更新过，请先刷新页面。"))
			: (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationLifecycle.5445494f", { p0: sessionId }) : ("DSH Session 列表同步超时，请刷新页面后重试：" + sessionId))), {
			code: missing ? "TAVERN_SESSION_NOT_LISTED" : "TAVERN_SESSION_LIST_TIMEOUT"
		});
	}

	function wait(sessionId) {
		if (ready(sessionId)) return Promise.resolve();
		if (active.has(sessionId)) return active.get(sessionId);
		const task = synchronize(sessionId).finally(function () { active.delete(sessionId); });
		active.set(sessionId, task);
		return task;
	}

	async function open(sessionId, signal) {
		signal?.throwIfAborted();
		try { await options.open(sessionId, signal); signal?.throwIfAborted(); return; }
		catch (error) { if (!isUnknownSession(error)) throw error; }
		signal?.throwIfAborted();
		await wait(sessionId);
		signal?.throwIfAborted();
		await options.open(sessionId, signal);
		signal?.throwIfAborted();
	}

	return Object.freeze({ ready: ready, wait: wait, open: open });
}

export function formatSessionCreateError(error) {
	const raw = error instanceof Error ? error : new Error(String(error && error.message || error || (globalThis.__dshTavernT?.("conversationLifecycle.11b9280e") ?? "创建对话失败")));
	const message = String(raw.message || "");
	const rpcError = error && typeof error === "object" ? error.rpcError : null;
	const rawCode = String(rpcError && rpcError.code || error && error.code || "");
	if (rawCode === "workspace/installation-directory") {
		const path = rpcError?.details?.path || error?.details?.path || "";
		const hint = globalThis.__dshTavernT?.("conversationLifecycle.installationDirectory")
			?? "应用更新可能覆盖安装目录中的文件。请将资源目录移到安装目录外，再重新打开对话。";
		return new Error(path ? hint + "\n" + path : hint, { cause: error });
	}
	const matchedCode = rawCode === "agent-preset/invalid" || rawCode === "agent-preset/not-found"
		? rawCode
		: (/\b(agent-preset\/(?:invalid|not-found))\b/.exec(message)?.[1] || "");
	if (!matchedCode) return raw;
	if (message.includes("profiles/tavern/cordis.patch.yml")) return raw;
	const presetFromData = rpcError && rpcError.data && typeof rpcError.data.agentPreset === "string"
		? rpcError.data.agentPreset.trim()
		: (error && error.data && typeof error.data.agentPreset === "string" ? error.data.agentPreset.trim() : "");
	const presetFromMessage = /Unknown agent preset:\s*([^\s,;:]+)/i.exec(message)?.[1] || "";
	const agentPreset = presetFromData || presetFromMessage;
	const prefix = agentPreset ? ("失效预设：" + agentPreset + "。") : "";
	const hint = prefix + "请检查 profiles/tavern/cordis.patch.yml 中的 agent-preset-registry.selectedDefault（可删除该行或改为 tavern 后重启 DSH）。";
	const formatted = new Error(message + "\n" + hint, { cause: raw });
	if (raw.code !== undefined) formatted.code = raw.code;
	if (rpcError) formatted.rpcError = rpcError;
	if (agentPreset) formatted.agentPreset = agentPreset;
	return formatted;
}

// Pass agentPreset: "tavern" on Session creation so a broken/foreign selectedDefault
// in profiles/tavern/cordis.patch.yml cannot block Tavern starts; ensurePreset remains
// as an idempotent fallback for hosts that ignore agentPreset on create.
export function createConversationHostAdapter(ctx) {
	let injectedAgentPresets;
	if (ctx && typeof ctx.inject === "function") {
		ctx.inject(["remote.agentPresets"], function (scope) {
			const service = scope.remote.agentPresets;
			injectedAgentPresets = service;
			return function () {
				if (injectedAgentPresets === service) injectedAgentPresets = undefined;
			};
		});
	}
	return Object.freeze({
		workspaceId: function (snapshot, sessionId) {
			const items = snapshot.items || [];
			const owner = sessionId && items.find(function (item) { return (item.sessionIds || []).includes(sessionId); });
			// Without an owning workspace the caller has no specific workspace in mind; let the
			// play workspace resolver ask for Tavern's resources root instead of trusting list
			// order, whose first item can be a workspace copied from another platform.
			return (owner && owner.workspaceId) || "";
		},
		// uiWorkspace.connectWorkspace may reuse a blank Session that already has a
		// Tavern opening and a locked preset. New conversations must have their own Session.
		connectWorkspace: async function (workspaceId) {
			try {
				return await ctx.sessions.create({ workspaceId: workspaceId, agentPreset: "tavern" });
			} catch (error) {
				throw formatSessionCreateError(error);
			}
		},
		forkSession: function (sessionId, atSeq) {
			if (!ctx.sessions || typeof ctx.sessions.fork !== "function") throw new Error((globalThis.__dshTavernT?.("conversationLifecycle.c59e1773") ?? "当前 DSH 版本不支持原生分叉，请升级 DSH 后重试"));
			return ctx.sessions.fork({ sessionId: sessionId, atSeq: atSeq, increaseTitle: true });
		},
		ensurePreset: async function (sessionId, request) {
			// Select before writing the opening; the Session stream publishes preset state.
			// Keep Tavern's private Skill roots; its preset also mounts Cordis tools for card workbenches.
			const agentPreset = "tavern";
			let agentPresets = injectedAgentPresets;
			if (!agentPresets) {
				try {
					agentPresets = ctx.remote && ctx.remote.agentPresets;
				} catch (error) {
					if (!error || !/without inject/.test(String(error.message || error))) throw error;
				}
			}
			if (agentPresets && typeof agentPresets.select === "function") {
				const result = await agentPresets.select(sessionId, agentPreset);
				if (!result.ok) throw new Error(result.error && result.error.message || (globalThis.__dshTavernT?.("conversationLifecycle.1835d0a3") ?? "无法切换到酒馆模式"));
				return;
			}
			// DSHA 1.1 exposes the same host operation on the authenticated
			// connection API and wraps the result in the request envelope.
			const legacyAgentPresets = ctx.connection && ctx.connection.api && ctx.connection.api.agentPresets;
			if (!legacyAgentPresets || typeof legacyAgentPresets.select !== "function") throw new Error((globalThis.__dshTavernT?.("conversationLifecycle.426b3a82") ?? "当前 DSHA 版本不支持切换酒馆模式，请升级 DSHA 后重试"));
			const response = await legacyAgentPresets.select({ sessionId: sessionId, agentPreset: agentPreset });
			const result = response && response.result;
			if (!result || !result.ok) throw new Error(result && result.error && result.error.message || (globalThis.__dshTavernT?.("conversationLifecycle.1835d0a3") ?? "无法切换到酒馆模式"));
		}
	});
}

export function createConversationAttemptStore(storage) {
    const memory = new Map();
    const prefix = "dsh-tavern-pending-start:";
    return {
        get(key) {
            if (memory.has(key)) return memory.get(key);
            try {
                const value = JSON.parse(storage.getItem(prefix + key) || "null");
                if (value && typeof value.sessionId === "string" && value.sessionId) return value;
            } catch (_) {}
        },
        set(key, value) {
            memory.set(key, value);
            storage.setItem(prefix + key, JSON.stringify(value));
        },
        delete(key) { memory.delete(key); storage.removeItem(prefix + key); },
        complete(sessionId) {
            const keys = new Set(memory.keys());
            for (let index = 0; index < storage.length; index++) {
                const key = storage.key(index);
                if (key && key.startsWith(prefix)) keys.add(key.slice(prefix.length));
            }
            for (const key of keys) if (this.get(key)?.sessionId === sessionId) this.delete(key);
        }
    };
}

export function createConversationLifecycleModule(options) {
    for (const method of ["archiveCurrent", "resolveWorkspace", "connectWorkspace", "waitForSession", "ensurePreset", "createChat", "rememberPending", "finishOpen"]) {
        if (!options || typeof options[method] !== "function") throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationLifecycle.57f9990c", { p0: method }) : ("Conversation Lifecycle 缺少 " + method + " adapter")));
    }
    const attempts = options.attempts || new Map();
    const running = new Map();
    function start(request) {
        // Preview tokens are ephemeral; retries after re-opening the picker
        // must still find the Session belonging to the same user choice.
        const fields = [request.kind, request.targetMode, request.card && request.card.path,
            request.openingId, request.userName, request.requestMode, request.task, request.pending];
        if (request.playerPersonaId !== undefined) fields.push(request.playerPersonaId);
        const key = JSON.stringify(fields);
        if (running.has(key)) return running.get(key);
        const work = run(request, key).finally(() => running.delete(key));
        running.set(key, work);
        return work;
    }
    async function run(request, key, replacingAttempt = false) {
        let phase = (globalThis.__dshTavernT?.("conversationLifecycle.b1697ca8") ?? "清理当前空白对话");
        let attempt = attempts.get(key);
        const resumedAttempt = Boolean(attempt);
        const timing = options.trace ? options.trace("startGame") : null;
        const step = (name, work) => timing ? timing.measure(name, work) : work();
        let successful = false;
        try {
            const existingId = attempt?.sessionId || (!replacingAttempt && request.preparedSessionId) || "";
            if (!replacingAttempt) await step("archiveCurrent", () => options.archiveCurrent(existingId));
            if (!attempt) {
                let sessionId = existingId;
                if (!sessionId) {
                    phase = request.kind === "card" ? (globalThis.__dshTavernT?.("conversationLifecycle.54cc1ad4") ?? "准备卡片工作区") : (globalThis.__dshTavernT?.("conversationLifecycle.9cde6ed3") ?? "准备游玩工作区");
                    const workspaceId = request.preparedWorkspaceId || await step("resolveWorkspace", () => options.resolveWorkspace(request));
                    phase = (globalThis.__dshTavernT?.("conversationLifecycle.2e9be3af") ?? "创建 DSH Session");
                    sessionId = await step("connectWorkspace", () => options.connectWorkspace(workspaceId));
                }
                attempt = { sessionId, initialized: false };
                attempts.set(key, attempt);
            }
            const sessionId = attempt.sessionId;
            phase = (globalThis.__dshTavernT?.("conversationLifecycle.96f7e11f") ?? "等待 DSH Session 就绪");
            await step("waitForSession", () => options.waitForSession(sessionId));
            if (!attempt.initialized) {
                if (!attempt.presetReady) {
                    phase = (globalThis.__dshTavernT?.("conversationLifecycle.fe25421e") ?? "切换到酒馆模式");
                    try {
                        await step("ensurePreset", () => options.ensurePreset(sessionId, request));
                    } catch (error) {
                        const locked = error && error.code === "agent-preset/locked" || /agent-preset\/locked|This session has already started/i.test(String(error && error.message || error || ""));
                        // Records written before presetReady existed have already passed
                        // this step when their native opening locked the Session. Only a
                        // persisted attempt may recover here; a fresh prepared Session must
                        // still expose a preset mismatch instead of masking it.
                        if (!resumedAttempt || !locked) throw error;
                    }
                    // Native opening events start the Session. If their later Chat
                    // marker fails, selecting the preset again is rejected as locked;
                    // persist this boundary so both in-place and reloaded retries resume
                    // at the idempotent Chat recovery instead.
                    attempt = Object.assign({}, attempt, { presetReady: true });
                    attempts.set(key, attempt);
                }
                phase = request.kind === "card" ? (globalThis.__dshTavernT?.("conversationLifecycle.6f80c061") ?? "创建卡片工作台对话") : (globalThis.__dshTavernT?.("conversationLifecycle.0ae4dcb1") ?? "写入人物卡开场白");
                await step("createChat", () => options.createChat(request, sessionId));
                attempt = { sessionId, initialized: true };
                attempts.set(key, attempt);
            }
            phase = (globalThis.__dshTavernT?.("conversationLifecycle.6b722669") ?? "同步并打开 DSH Session");
            const pending = Object.assign({}, request.pending || {}, { sessionId, targetMode: request.targetMode });
            options.rememberPending(pending);
            await step("finishOpen", () => options.finishOpen(pending));
            attempts.delete(key);
            successful = true;
            return { sessionId, pending };
        } catch (error) {
            const failure = formatSessionCreateError(error);
            failure.phase = phase;
            failure.sessionId = attempt && attempt.sessionId;
            // Older servers send only the message for a native session that never became writable.
            const unavailable = ["TAVERN_SESSION_NOT_LISTED", "TAVERN_SESSION_LIST_TIMEOUT", "TAVERN_SESSION_NOT_WRITABLE"].includes(error?.code)
                || /^无法写入 DSH 会话开场白:/.test(failure.message);
            if (attempt && !attempt.initialized && unavailable) {
                attempts.delete(key);
                if (resumedAttempt && !replacingAttempt) return run(request, key, true);
                failure.message = (globalThis.__dshTavernT ? globalThis.__dshTavernT("conversationLifecycle.fdc24b6b", { p0: failure.message }) : ("已清除本次启动记录，可以重试新建对话。" + failure.message));
            }
            throw failure;
        } finally { if (timing) timing.finish(successful); }
    }
    return { start };
}

// Only workspace preparation is speculative; Sessions belong to confirmed starts.
export function createConversationPrewarmModule(options) {
    let active = null;
    function cancel() { active = null; }
    function ownerChangedError() {
        const message = globalThis.__dshTavernT
            ? globalThis.__dshTavernT("conversationLifecycle.prewarmOwnerChanged")
            : "会话或工作区已变化，请重新打开开局预览后再开始。";
        return Object.assign(new Error(message), { code: "TAVERN_PREWARM_OWNER_CHANGED" });
    }
    function sameOwner(record, owner) {
        return record.sessionId === String(owner && owner.sessionId || "")
            && record.workspaceId === String(owner && owner.workspaceId || "");
    }
    function liveOwner() {
        if (typeof options.currentOwner !== "function") return null;
        const value = options.currentOwner() || {};
        return { sessionId: value.sessionId, workspaceId: value.workspaceId };
    }
    function begin(request) {
        const record = {
            key: String(request.key || ""),
            sessionId: String(request.sessionId || ""),
            workspaceId: String(request.workspaceId || ""),
            request,
            promise: Promise.resolve().then(() => options.resolveWorkspace(request))
        };
        active = record;
        record.promise.catch(() => {});
        return record.promise;
    }
    async function claim(key, owner = {}) {
        const record = active;
        if (!record || record.key !== String(key || "")) return "";
        if (!sameOwner(record, owner)) {
            active = null;
            throw ownerChangedError();
        }
        // Keep the preview's owner on retry and repeat a failed lookup for that owner.
        const pending = record.promise ||= Promise.resolve().then(() => options.resolveWorkspace(record.request));
        try {
            return await pending;
        } catch (error) {
            if (record.promise === pending) record.promise = null;
            throw error;
        } finally {
            const after = liveOwner();
            if (active !== record || (after && !sameOwner(record, after))) {
                if (active === record) active = null;
                throw ownerChangedError();
            }
        }
    }
    return Object.freeze({ begin, claim, cancel });
}

export function createStartChatRequest({ call, seedView }) {
    return async function (request, sessionId) {
        const result = await call("startChat", {
            path: request.card && request.card.path ? request.card.path : "",
            sessionId: sessionId,
            mode: request.targetMode,
            cardTask: request.task || "",
            openingId: request.openingId || "",
            preparationId: request.preparationId || "",
            userName: request.userName || (request.targetMode === "card" ? (globalThis.__dshTavernT?.("common.5630b886") ?? "你") : ""),
            playerPersonaId: request.playerPersonaId,
            requestMode: "dsh"
        });
        // startChat already returned the new chat's complete first view. The
        // conversation consumes it on first subscribe instead of projecting it twice.
        if (result?.view) seedView?.(sessionId, result.view);
        return result;
    };
}
