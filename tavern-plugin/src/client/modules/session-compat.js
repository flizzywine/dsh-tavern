// 兼容垫层：为 tavern 客户端提供 0.2.0 已删除的会话 API 等价物。
//
// 0.1.5 的 ctx.sessions 提供 { list, current, open(), clear(), binding(id), scope(id) }；
// 0.2.0 只保留 { list, binding(id), scope(id), create(), fork() }，「当前会话」改为
// 主视图 retain（retainedBy.mainView）的推导属性，打开/关闭会话由 uiWorkspace 服务负责。
// tavern 侧栏、会话选择器、恢复模块都还在用旧形状，这里一次性补齐，避免散落的 typeof 兜底。

function mainSessionId(snapshot) {
	const items = Object.values((snapshot && snapshot.byId) || {});
	// 0.2.0：主视图 retain 的会话即「当前会话」（dsh-client-ui-workspace 的同一判据）。
	for (const row of items) {
		if (row && row.retainedBy && (row.retainedBy.mainView ?? 0) > 0) return row.id;
	}
	// 回退：0.1.5 的快照带 current / selected 语义，老宿主直接沿用。
	if (snapshot && typeof snapshot.current === "string" && snapshot.current) return snapshot.current;
	return "";
}

// 统一取「当前主会话」：compat 视图（createSessionCompat）的 current 已经是主视图
// 推导值；宿主基线对象（0.1.5 的 ctx.sessions、测试替身、服务端 headless 执行器）
// 只有裸 list 时回退到快照判定。0.2.0 删掉了顶层 current，散落的直接读取会永远得到
// 空串，卡片脚本运行时就选不中会话。
function tavernMainSessionId(sessions) {
	if (!sessions) return "";
	if (typeof sessions.current === "string" && sessions.current) return sessions.current;
	const snapshot = sessions.list && typeof sessions.list.getSnapshot === "function" ? sessions.list.getSnapshot() : null;
	return mainSessionId(snapshot);
}

// Native sessions are torn down as soon as mainView drops its reference. Keep a
// few recently-visited sessions resident so A -> B -> A within the retention
// window reuses the same event stream and streaming tail instead of reopening
// readPage + follow. This is deliberately separate from the ten-minute browser
// resource retention: it holds the host Session, not only Tavern's view cache.
const TAVERN_RECENT_SESSION_RETENTIONS = new WeakMap()
function createTavernRecentSessionRetention(sessions, options) {
	if (!sessions || typeof sessions.retain !== 'function') return null
	const existing = TAVERN_RECENT_SESSION_RETENTIONS.get(sessions)
	if (existing) return existing
	const settings = options || {}
	// 手机在 5~8 个对话之间来回切：只留 4 个宿主会话时，第 5 个一起就要把最早那个
	// 拆掉，再切回去等于重开整条事件流 + 重读 page，切一次卡一次。窗口提到 8 个/3 分钟，
	// 仍然是显式可配置参数（保留参数优先）。
	const limit = Number.isSafeInteger(settings.limit) ? Math.max(1, settings.limit) : 8
	const durationMs = Number.isSafeInteger(settings.durationMs) ? Math.max(1000, settings.durationMs) : 180 * 1000
	const busyRetryMs = Number.isSafeInteger(settings.busyRetryMs) ? Math.max(1000, settings.busyRetryMs) : 5 * 1000
	const records = new Map()
	const setTimer = function (run, ms) {
		if (typeof window !== 'undefined' && window && typeof window.setTimeout === 'function') return window.setTimeout(run, ms)
		return setTimeout(run, ms)
	}
	const clearTimer = function (timer) {
		if (typeof window !== 'undefined' && window && typeof window.clearTimeout === 'function') window.clearTimeout(timer)
		else clearTimeout(timer)
	}
	function snapshotRow(id) {
		const snapshot = sessions.list && typeof sessions.list.getSnapshot === 'function' ? sessions.list.getSnapshot() : null
		return snapshot && snapshot.byId && snapshot.byId[id] || null
	}
	function isRemoved(id) {
		try {
			const binding = typeof sessions.binding === 'function' ? sessions.binding(id) : null
			const snapshot = binding && binding.session && typeof binding.session.getSnapshot === 'function'
				? binding.session.getSnapshot() : null
			return Boolean(snapshot && snapshot.removed === true)
		} catch (_) { return false }
	}
	function busy(id) {
		if (isRemoved(id)) return false
		if (snapshotRow(id) && snapshotRow(id).running === true) return true
		try {
			const binding = typeof sessions.binding === 'function' ? sessions.binding(id) : null
			const snapshot = binding && binding.session && typeof binding.session.getSnapshot === 'function'
				? binding.session.getSnapshot() : null
			return Boolean(snapshot && snapshot.running === true)
		} catch (_) { return false }
	}
	function release(id) {
		const record = records.get(id)
		if (!record) return
		records.delete(id)
		if (record.timer !== null) clearTimer(record.timer)
		try { if (record.reference && typeof record.reference.release === 'function') record.reference.release() } catch (_) {}
	}
	function schedule(record, delay) {
		if (record.timer !== null) clearTimer(record.timer)
		record.timer = setTimer(function () {
			record.timer = null
			if (records.get(record.id) !== record) return
			if (busy(record.id)) { schedule(record, busyRetryMs); return }
			release(record.id)
		}, delay)
	}
	function prune() {
		while (records.size > limit) {
			let victim = null
			for (const id of records.keys()) {
				if (!busy(id)) { victim = id; break }
			}
			// A generating session keeps its stream until the turn settles; when every
			// recent session is busy, let the map grow rather than detach live work.
			if (victim === null) break
			release(victim)
		}
	}
	function hold(sessionId) {
		const id = String(sessionId || '')
		if (id === '') return
		// 已离开宿主实时列表或已标记 removed 的会话绝不继续 retain，
		// 避免切回时一直命中失效的 Session 实例（「会话不可用」）。
		if (!snapshotRow(id) || isRemoved(id)) {
			release(id)
			return
		}
		const existingRecord = records.get(id)
		if (existingRecord) {
			records.delete(id)
			records.set(id, existingRecord)
			schedule(existingRecord, durationMs)
			return
		}
		let reference
		try { reference = sessions.retain(id, { source: 'tavern:recent', facets: { conversation: true } }) } catch (_) { return }
		const record = { id: id, reference: reference, timer: null }
		records.set(id, record)
		schedule(record, durationMs)
		prune()
	}
	let observedMain = mainSessionId(sessions.list && typeof sessions.list.getSnapshot === 'function' ? sessions.list.getSnapshot() : null)
	// 从宿主原生会话栏切走时不会经过 compat.open：若切走的那局仍在后台生成，立刻补挂
	// tavern:recent，保证切回来时能直接拿到热事件流与流式尾部。
	// 同时在列表刷新时立即释放已失效（removed 或已移出列表）的保活句柄，让宿主及时销毁死实例。
	const unsubscribeList = sessions.list && typeof sessions.list.subscribe === 'function'
		? sessions.list.subscribe(function () {
			for (const id of Array.from(records.keys())) {
				if (!snapshotRow(id) || isRemoved(id)) release(id)
			}
			const nextMain = mainSessionId(sessions.list && typeof sessions.list.getSnapshot === 'function' ? sessions.list.getSnapshot() : null)
			if (nextMain === observedMain) return
			const previousMain = observedMain
			observedMain = nextMain
			if (previousMain && previousMain !== nextMain && snapshotRow(previousMain) && !isRemoved(previousMain) && busy(previousMain)) {
				hold(previousMain)
			}
		})
		: null
	function dispose() {
		if (typeof unsubscribeList === 'function') unsubscribeList()
		for (const id of Array.from(records.keys())) release(id)
		TAVERN_RECENT_SESSION_RETENTIONS.delete(sessions)
	}
	return Object.freeze({ hold: hold, release: release, isRemoved: isRemoved, dispose: dispose,
		inspect: function () { return Array.from(records.keys()) } })
}

// createSessionCompat(sessions) -> 兼容后的 sessions 视图
// 返回的新对象保留 list/binding/scope/create/fork/refresh 原样，并补回：
//   current    —— 主会话 id（0.1.5 语义，随列表快照推导）
//   open(id)   —— 切到某会话（0.2.0 用 uiWorkspace.openSession，缺失时退化为 retain）
//   clear()    —— 取消当前选择（0.2.0 用 uiWorkspace.clearMain）
function createSessionCompat(sessions, uiWorkspace) {
	if (!sessions || typeof sessions.list !== "object" || sessions.list === null) return sessions;
	const compat = {
		list: sessions.list,
		binding: sessions.binding ? sessions.binding.bind(sessions) : undefined,
		scope: sessions.scope ? sessions.scope.bind(sessions) : undefined,
		create: sessions.create ? sessions.create.bind(sessions) : undefined,
		fork: typeof sessions.fork === "function" ? sessions.fork.bind(sessions) : undefined,
		refresh: typeof sessions.refresh === "function" ? sessions.refresh.bind(sessions) : undefined,
		refreshSubagents: typeof sessions.refreshSubagents === "function" ? sessions.refreshSubagents.bind(sessions) : undefined,
		retain: typeof sessions.retain === "function" ? sessions.retain.bind(sessions) : undefined,
		subagentAddress: typeof sessions.subagentAddress === "function" ? sessions.subagentAddress.bind(sessions) : undefined,
	};

	const recentRetention = createTavernRecentSessionRetention(sessions);
	compat.holdRecent = function (sessionId) { if (recentRetention) recentRetention.hold(sessionId); };
	compat.disposeRecentRetention = function () { if (recentRetention) recentRetention.dispose(); };

	Object.defineProperty(compat, "current", {
		enumerable: true,
		get: function () {
			const snapshot = sessions.list.getSnapshot ? sessions.list.getSnapshot() : null;
			return mainSessionId(snapshot);
		},
	});

	// 0.1.5 的 open() 同步返回；这里统一返回 Promise，调用点已 await。
	//
	// 0.2.0 的 uiWorkspace.openSession → replaceMain 会立即 sessions.retain(target)，
	// 而 retain 在宿主基线快照里没有这一行时同步抛「unknown session」。宿主基线只在
	// session.list 响应落地后才增长；点击旧存档时若首屏拉取尚未返回（或曾被排入同一次
	// in-flight 拉取），retain 就会先行失败。因此在真正打开前先确认列表里已有这一行：
	// 没有就强制刷新基线（refreshList 的 single-flight 会把并发刷新合并成同一次拉取，
	// 所以要重读到行出现为止，或到确认它真的不在为止），让 retain 找得到目标。
	function knownSession(sessionId) {
		const snapshot = sessions.list && typeof sessions.list.getSnapshot === "function" ? sessions.list.getSnapshot() : null;
		return Boolean(snapshot && snapshot.byId && snapshot.byId[sessionId]);
	}
	// 宿主的 refresh 是 single-flight：紧接着再 await 一次只会拿到同一次拉取的结果，
	// 连拉三次等于白等。让出一拍再重试，才可能读到新出现的那一行。
	function retireTick() {
		return new Promise(function (resolve) {
			if (typeof window !== "undefined" && typeof window.setTimeout === "function") window.setTimeout(resolve, 80);
			else setTimeout(resolve, 80);
		});
	}
	async function ensureKnownSession(target, attempts) {
		for (let index = 0; index < attempts; index += 1) {
			if (knownSession(target)) return true;
			try { await compat.refresh(); } catch (_) { /* 单次拉取失败由下一次重试兜底 */ }
			if (knownSession(target)) return true;
			if (index + 1 < attempts) await retireTick();
		}
		return knownSession(target);
	}
	compat.open = function (sessionId, signal) {
		signal?.throwIfAborted();
		if (sessionId && typeof sessionId === "object" && typeof sessionId.childSessionId === "string" && sessionId.childSessionId) {
			return openTarget(sessionId);
		}
		const target = String(sessionId || "");
		if (!target) return compat.clear();
		if (knownSession(target)) return openTarget(target);
		return ensureKnownSession(target, 3).then(function (known) {
			signal?.throwIfAborted();
			// 基线里始终没有这一行：交给调用方处理（recovery 判定 unknown session 后
			// 继续等待，或直接把「会话不存在」暴露给用户）。
			if (!known && typeof compat.onMissingSession === "function") compat.onMissingSession(target);
			return openTarget(target);
		});
	};
	function openTarget(target) {
		const targetId = typeof target === "string" ? target : String(target && target.childSessionId || "");
		if (recentRetention && targetId && (!knownSession(targetId) || recentRetention.isRemoved(targetId))) {
			recentRetention.release(targetId);
		}
		if (uiWorkspace && typeof uiWorkspace.openSession === "function") {
			// Acquire the previous Session before replaceMain releases it. The reference
			// keeps its event stream (and any running turn) alive for the hot-return window.
			const previous = compat.current;
			if (previous && previous !== targetId) compat.holdRecent(previous);
			return Promise.resolve(uiWorkspace.openSession(target));
		}
		// 兜底：至少 retain 一次，让 summary+binding 两个就绪条件成立。
		// 未知会话的 sessions.retain 错误冒泡给 recovery 的 isUnknownSession 判定。
		if (typeof compat.retain === "function") {
			compat.retain(target, { source: "tavern", facets: { conversation: true } });
		}
		return Promise.resolve();
	}

	compat.clear = function () {
		if (uiWorkspace && typeof uiWorkspace.clearMain === "function") {
			compat.holdRecent(compat.current);
			return Promise.resolve(uiWorkspace.clearMain());
		}
		return Promise.resolve();
	};

	return compat;
}

// sessionListAdapters(sessions) -> createSessionListRecoveryModule 的适配器集合。
//
// 0.2.0 的会话 scope 只在被 retain 之后才存在，create() 出来的会话先只有列表
// placeholder 行。若 binding 只读 scope，新建会话在 wait() 里永远不就绪，
// 8 秒后必然抛「DSH Session 列表同步超时」。这里以列表行兜底：就绪 = 会话已进列表，
// scope 由 open() 走 uiWorkspace 时再 materialize。
function sessionListAdapters(sessions) {
	const readRow = function (sessionId) {
		const snapshot = sessions.list && typeof sessions.list.getSnapshot === "function" ? sessions.list.getSnapshot() : null;
		return (snapshot && snapshot.byId && snapshot.byId[sessionId]) || undefined;
	};
	return {
		summary: readRow,
		binding: function (sessionId) {
			return (typeof sessions.binding === "function" ? sessions.binding(sessionId) : undefined) || readRow(sessionId);
		},
		refresh: function () { return typeof sessions.refresh === "function" ? sessions.refresh() : Promise.resolve(); },
		open: function (sessionId, signal) { return sessions.open(sessionId, signal); },
		isUnknownSession: function (error) {
			// 0.1.5 选中未知会话报 sessions.select；0.2.0 的 retain 报 sessions.retain。
			return /sessions\.(select|retain): unknown session/i.test(String(error && error.message || error || ""));
		},
	};
}
