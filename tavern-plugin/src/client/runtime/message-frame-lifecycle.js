// A card figure's face by alias or name: the identity resolver's card figure (config.characters[] holds every enabled
// figure of the card's and the global packs) and its avatarMedia.default, the face its transcript bubbles show (bubbles.js),
// as this session's avatar-cache descriptor; null for a name with no figure or no face. The one rule for the stage widgets'
// faces (source-widgets useCardFaces, handed over as characters.face) and the chat card frames' (bubbleCardFaceBlobs).
function bubbleCardFace(config, name, sessionId) {
    const descriptor = name ? bubbleCharacter(config, name)?.avatarMedia?.default : null;
    return descriptor ? {...descriptor, sessionId} : null;
}
// A chat card frame's faces (its window.DshCardFaces.faces, frame-document.js): each named figure's card face, prepared in
// the session avatar cache as the transcript prepares its rows' and handed over as a Blob the frame makes its own URL of
// (a sandboxed frame cannot load the host's). A name without a face is left out; a card without bubble settings has none.
// The avatar cache is bound to a session by the stage client's session observation; with the stage off (or not started
// yet) nothing binds it, so a frame binds it itself before preparing its face (as the transcript rows work with the stage off).
// A card shows its face in a photo window well above transcript avatar size (a badge photo is ~130 CSS px wide, cover-fitted),
// and the frame cannot resample: the face is cut at 256 CSS px (x devicePixelRatio) so it stays sharp when scaled to the window.
const BUBBLE_FRAME_FACE_PX = 256;
// One face (an avatar-cache descriptor of this session) cut at px CSS px: a session Blob URL, or null when it cannot be leased.
async function bubbleFaceUrl(sessionId, face, px) {
        if (avatarCache.sessionId === null) avatarCache.select(sessionId);
        avatarCache.revision(face.ref.packId, face.revision);
        // the stage client is up but its session has no resource authority yet: the face waits for it
        const session = stageSessions.get(sessionId);
        if (stageSessions.resourceOwner && session?.subscribe && !session.getSnapshot().source) await new Promise(resolve => {
            const stop = session.subscribe(() => { if (session.getSnapshot().source) { stop(); resolve(); } });
        });
        const source = session?.getSnapshot().source, authority = source ? JSON.stringify([source.sessionId,source.authorityEpoch]) : null;
        let url = avatarCache.get(face,px);
        if (!url && !(stageSessions.resourceOwner && !authority)) {
            const pool = bubbleMediaPool.retain(), {sessionId: _session, ...descriptor} = face;
            try {
                const pin = await pool.owner.acquire(descriptor, authority);
                try { url = await avatarCache.prepare(face,pin.handle.url,px); } finally { pin.release(); }
            } catch (_) { /* an unleasable face is left out, as the transcript leaves its avatar empty */ } finally { pool.release(); }
        }
        // a face that could not be cut at this size still shows as the transcript's smaller one
        return url || avatarCache.ready(face) || null;
}
async function bubbleCardFaceBlobs(sessionId, names) {
    const data = bubbleStore.get(sessionId) || await rpc("getDialogueBubbles", { sessionId: sessionId }, sessionId);
    const faces = await Promise.all([...new Set(names)].map(async name => {
        const face = bubbleCardFace(data?.config, name, sessionId);
        const url = face && await bubbleFaceUrl(sessionId, face, BUBBLE_FRAME_FACE_PX);
        return url ? {name, blob: await (await fetch(url)).blob()} : null;
    }));
    return faces.filter(Boolean);}
// The page asks the lease projection for its selected seats, not for a card-wide name lookup.
async function gameFigureRows(sessionId, figures, extraNames = []) {
    const names = [...new Set([...Object.keys(figures), ...extraNames])];
    if (!names.length) return [];
    const result = await rpc('getStageLeasePresentation', {sessionId, actors:[], names, figures, scene:null}, sessionId);
    if (result.status !== 'ready') return [];
    const {avatars, lent} = result.value;
    return Promise.all(lent.map(async row => {
        const figure = avatars.find(item => item.alias === row.alias), descriptor = figure?.avatarUrl;
        const src = descriptor && await bubbleFaceUrl(sessionId, {...descriptor, outfitKey:figure.avatarOutfitKey || figure.outfitKey, stateId:figure.avatarStateId || figure.state?.id, sessionId}, 96);
        const still = packFigureStill(figure);
        return {...row, face:src ? {src} : null, still:still && {...still, packId:row.ref.packId}};
    }));
}
// A chat card frame's media (its window.DshCardAssets.asset, frame-document.js), as a stage card page's DshCardPage.asset:
// {kind, id, variant?, file?, size?} → an image of the card's own bound packs, located by the shared lookup
// (locateCardPageAsset, in binding order). The frame shows it at size CSS px (default 256) and cannot resample, so the
// host picks the thumbnail for size x devicePixelRatio; it is fetched here and handed over as a Blob (a sandboxed frame
// cannot load the host's URLs). If the image is unavailable, the call rejects and the frame can show its own placeholder.
function cardFrameAssetRef(args) {
    const text = value => typeof value === "string" && value.length > 0 && value.length <= 200;
    const optional = value => value === undefined || value === null || text(value);
    const size = args?.size === undefined || args?.size === null ? 256 : Number(args.size);
    if (!text(args?.kind) || !text(args?.id) || !optional(args.variant) || !optional(args.file) || !(size > 0 && size <= 4096))
        throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.d635a839") ?? "DshCardAssets.asset 需要 {kind, id, variant?, file?, size?}"));
    return {ref: {kind: args.kind, id: args.id, ...(args.variant ? {variant: args.variant} : {}), ...(args.file ? {file: args.file} : {})}, size};
}
async function cardFrameAssetBlob(sessionId, args) {
    const {ref, size} = cardFrameAssetRef(args);
    const px = Math.ceil(size * (Number(window.devicePixelRatio) || 1));
    const place = (await rpc("locateCardFrameAsset", {sessionId, ref, px}, sessionId))?.place;
    if (!place?.hash) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrameLifecycle.fdfaa2a7", { p0: ref.kind, p1: ref.id }) : ("本卡的素材包里没有图片 " + ref.kind + " / " + ref.id)));
    const response = await fetch("/api/dsh-asset-library/v2/thumbnail?v=2&packId=" + encodeURIComponent(place.packId) + "&hash=" + encodeURIComponent(place.hash) + "&size=" + place.size, {credentials: "same-origin"});
    if (!response.ok) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrameLifecycle.b245f617", { p0: response.status }) : ("素材读取失败 " + response.status)));
    return await response.blob();
}		const TAVERN_FRAME_MAX_HEIGHT = 32000;
		function clampTavernFrameHeight(value) {
			const height = Number(value);
			return Number.isFinite(height) ? Math.max(48, Math.min(TAVERN_FRAME_MAX_HEIGHT, Math.ceil(height))) : 48;
		}
		function estimatedTavernFrameHeight(content) {
			const chars = String(content || "").length;
			return clampTavernFrameHeight(Math.max(160, Math.min(1200, 160 + Math.ceil(chars / 80) * 18)));
		}
		function tavernFrameHeightKey(props) {
			return ["dsh-tavern-frame-height", String(props.sessionId || ""), String(props.turn || 0), String(props.partIndex || 0), String(String(props.content || "").length)].join(":");
		}
		function restoredTavernFrameHeight(key, content) {
			try {
				const saved = Number(window.sessionStorage.getItem(key));
				if (Number.isFinite(saved) && saved >= 48) return clampTavernFrameHeight(saved);
			} catch (_) {}
			return estimatedTavernFrameHeight(content);
		}

		function nextTavernFrameToken() {
			return window.crypto && typeof window.crypto.randomUUID === "function" ? window.crypto.randomUUID() : String(Date.now()) + ":" + String(Math.random());
		}

		// Every card iframe used to inline the whole chat, including each floor's rendered
		// template output: frame size grew with history and frame count grew with it too.
		// Iframes read older floors on demand through historyAccess; only recent floors and
		// the frame's own floor travel inline. Template display output is a host rendering
		// artifact that card scripts do not read.
		const TAVERN_FRAME_INLINE_FLOORS = 48;
		const tavernFrameRows = new WeakMap(), tavernFrameMaskedRows = new WeakMap(), tavernFrameStubs = new WeakMap(), tavernFrameContexts = new WeakMap();
		function tavernFrameRow(row, visibility) {
			const data = row && typeof row === "object" && !row.stub ? row.pluginData : null;
			let base = row;
			if (data && (data.template_display !== undefined || data.template_rendered !== undefined)) {
				let view = tavernFrameRows.get(row);
				if (!view) {
					const pluginData = Object.assign({}, data);
					delete pluginData.template_display; delete pluginData.template_rendered;
					view = Object.assign({}, row, { pluginData: pluginData });
					tavernFrameRows.set(row, view);
				}
				base = view;
			}
			if (!visibility || !hasMvuVisibilityRules(visibility) || !base || typeof base !== "object" || base.stub) return base;
			const visKey = JSON.stringify(visibility);
			let byVis = tavernFrameMaskedRows.get(base);
			if (!byVis) { byVis = new Map(); tavernFrameMaskedRows.set(base, byVis); }
			if (byVis.has(visKey)) return byVis.get(visKey);
			const masked = maskMvuHelperMessageRow(base, visibility);
			byVis.set(visKey, masked);
			return masked;
		}
		function tavernFrameStub(row) {
			if (!row || typeof row !== "object" || row.stub) return row;
			let view = tavernFrameStubs.get(row);
			if (!view) {
				view = { pluginData: {}, message_id: row.message_id, role: row.role, message: "", swipe_id: row.swipe_id, swipes: [""], swipes_data: [], variables: {}, stub: true };
				if (row.is_hidden !== undefined) view.is_hidden = row.is_hidden;
				if (row.name !== undefined) view.name = row.name;
				tavernFrameStubs.set(row, view);
			}
			return view;
		}
		function tavernFrameHelperContext(context, turn) {
			if (!context || typeof context !== "object" || !Array.isArray(context.messages)) return context;
			let byTurn = tavernFrameContexts.get(context);
			if (!byTurn) { byTurn = new Map(); tavernFrameContexts.set(context, byTurn); }
			const visibility = context.mvuVisibility && hasMvuVisibilityRules(context.mvuVisibility) ? context.mvuVisibility : null;
			const key = String(Math.max(0, Number(turn) || 0)) + ":" + (visibility ? JSON.stringify(visibility) : "");
			if (byTurn.has(key)) return byTurn.get(key);
			const own = context.turnMessageIds && context.turnMessageIds[String(Math.max(0, Number(turn) || 0))];
			const inlineFrom = context.historyAccess ? context.messages.length - TAVERN_FRAME_INLINE_FLOORS : 0;
			const chatVariables = visibility && context.chatVariables && typeof context.chatVariables === "object" && context.chatVariables.stat_data
				? Object.assign({}, context.chatVariables, { stat_data: maskMvuStatDataForDisplay(context.chatVariables.stat_data, visibility) })
				: context.chatVariables;
			const view = Object.assign({}, context, {
				...(chatVariables !== context.chatVariables ? { chatVariables: chatVariables } : {}),
				messages: context.messages.map(function (row, index) {
					return index < inlineFrom && index !== Number(own) ? tavernFrameStub(row) : tavernFrameRow(row, visibility);
				})
			});
			byTurn.set(key, view);
			return view;
		}
		// Each update is compared once per frame; serialize each shared object only once.
		const tavernFrameJson = new WeakMap();
		function tavernFrameJsonOf(value) {
			if (!value || typeof value !== "object") return JSON.stringify(value);
			let json = tavernFrameJson.get(value);
			if (json === undefined) { json = JSON.stringify(value); tavernFrameJson.set(value, json); }
			return json;
		}

		function createTavernHelperContextUpdate(previous, next, previousTurn, nextTurn) {
			function clone(value) { return value === undefined ? undefined : JSON.parse(tavernFrameJsonOf(value)); }
			function same(left, right) { return left === right || tavernFrameJsonOf(left) === tavernFrameJsonOf(right); }
			const target = next && typeof next === "object" ? next : null;
			if (!target) return null;
			const turn = Math.max(0, Number(nextTurn) || 0);
			if (!previous || Number(previous.version) !== Number(target.version) || Number(target.stateRevision) < Number(previous.stateRevision)) {
				// Recovery replaces the view's state too; notify read-only renderers after installation.
				return { version: 1, kind: "snapshot", stateRevision: Math.max(0, Number(target.stateRevision) || 0), turn: turn, context: clone(target), events: ["MESSAGE_UPDATED", "mag_variable_update_ended"] };
			}
			const operations = [];
			const beforeMessages = Array.isArray(previous.messages) ? previous.messages : [];
			const afterMessages = Array.isArray(target.messages) ? target.messages : [];
			const shared = Math.min(beforeMessages.length, afterMessages.length);
			let variablesChanged = false;
			for (let index = 0; index < shared; index += 1) {
				if (same(beforeMessages[index], afterMessages[index])) continue;
				operations.push({ op: "message.replace", index: index, value: clone(afterMessages[index]) });
				if (!same(beforeMessages[index] && beforeMessages[index].variables, afterMessages[index] && afterMessages[index].variables)) variablesChanged = true;
			}
			if (afterMessages.length > shared) operations.push({ op: "messages.append", values: clone(afterMessages.slice(shared)) });
			if (afterMessages.length < beforeMessages.length) operations.push({ op: "messages.truncate", length: afterMessages.length });
			for (const key of ["turnMessageIds", "chatVariables", "scriptVariables", "globalVariables", "characterVariables", "worldbook", "character", "characterResourceAccess", "characterScriptAccess", "characterName", "playerName", "regexScripts", "lifecycleRevision", "historyAccess"]) {
				if (same(previous[key], target[key])) continue;
				operations.push({ op: "value.replace", key: key, value: clone(target[key]) });
				if (["chatVariables", "scriptVariables", "globalVariables", "characterVariables"].includes(key)) variablesChanged = true;
			}
			const stateRevision = Math.max(0, Number(target.stateRevision) || 0);
			if (operations.length === 0 && Number(previousTurn) === turn && Number(previous.stateRevision) === stateRevision) return null;
			const events = [];
			if (afterMessages.length > beforeMessages.length && afterMessages.slice(beforeMessages.length).some(function (message) { return message && message.role === "assistant"; })) events.push("MESSAGE_RECEIVED");
			if (operations.length > 0) events.push("MESSAGE_UPDATED");
			if (variablesChanged) events.push("mag_variable_update_ended");
			return { version: 1, kind: "patch", baseRevision: Math.max(0, Number(previous.stateRevision) || 0), stateRevision: stateRevision, turn: turn, operations: operations, events: events };
		}

		function applyTavernHelperContextUpdate(previous, update) {
			function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
			if (!update || Number(update.version) !== 1) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.5c3a04fe") ?? "不支持的 Helper Context 更新协议"));
			if (update.kind === "snapshot") return { context: clone(update.context || {}), turn: Math.max(0, Number(update.turn) || 0), events: Array.isArray(update.events) ? update.events.slice() : [] };
			const before = previous && typeof previous === "object" ? previous : {};
			if (update.kind !== "patch" || Math.max(0, Number(before.stateRevision) || 0) !== Math.max(0, Number(update.baseRevision) || 0)) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.5bc41a87") ?? "Helper Context 版本失配"));
			// Patch operations replace complete messages/values; untouched history stays shared.
			// Copy the envelope and message list so append/truncate never mutate the prior view.
			const context = Object.assign({}, before, { messages: Array.isArray(before.messages) ? before.messages.slice() : [] });
			for (const operation of Array.isArray(update.operations) ? update.operations : []) {
				if (operation.op === "message.replace") context.messages[Math.max(0, Number(operation.index) || 0)] = clone(operation.value);
				else if (operation.op === "messages.append") context.messages.push(...clone(Array.isArray(operation.values) ? operation.values : []));
				else if (operation.op === "messages.truncate") context.messages.length = Math.max(0, Number(operation.length) || 0);
				else if (operation.op === "value.replace") context[operation.key] = clone(operation.value);
			}
			context.stateRevision = Math.max(0, Number(update.stateRevision) || 0);
			return { context: context, turn: Math.max(0, Number(update.turn) || 0), events: Array.isArray(update.events) ? update.events.slice() : [] };
		}

		function applyTavernFrameVariableReceipt(previous, delta, apply) {
			return apply(previous, delta, function (messages, index, message) {
				const next = messages.slice();
				next[index] = message;
				return next;
			});
		}

		// One transport per document: a loading iframe retains its bootstrap baseline.
		// State changes are coalesced until ready; recovery uses the same wire protocol.
		function createTavernFrameContextChannel(document) {
			let node = null;
			let ready = false;
			let current = { context: document.helperContext, turn: document.turn };
			let awaitingProjection = false;
			return Object.freeze({
				attach: function (value) {
					node = value;
					if (!value) { ready = false; awaitingProjection = false; current = { context: document.helperContext, turn: document.turn }; }
				},
				accepts: function (event) { return Boolean(node && node.contentWindow && event.source === node.contentWindow && event.data && event.data.token === document.token); },
				element: function () { return node; },
				rememberVariableReceipt: function (result) {
					const before = current.context;
					if (!before) return;
					if (result.contextDelta) current.context = applyTavernFrameVariableReceipt(before, result.contextDelta, applyTavernVariableReceipt) || before;
					else if (result.context && isCurrentTavernHelperContext(before, result.context)) current.context = Object.assign({}, before, result.context);
					if (current.context.stateRevision > before.stateRevision) awaitingProjection = true;
				},
				sync: function (context, turn, mode) {
					if (mode === "ready") ready = true;
					if (!ready || !node || !node.contentWindow || !context) return;
					// Props may still be from before the direct write response.
					if (awaitingProjection && !isCurrentTavernHelperContext(current.context, context)) {
						if (mode !== "snapshot") return;
						context = current.context;
						turn = current.turn;
					} else awaitingProjection = false;
					const update = createTavernHelperContextUpdate(mode === "snapshot" ? null : current.context, context, current.turn, turn);
					if (!update) return;
					node.contentWindow.postMessage({ type: "dsh-tavern-helper-context-update", token: document.token, update: update }, "*");
					current = { context: context, turn: turn };
				}
			});
		}

		const tavernSessionFrameBeforeGenerate = new Set();
		function matchingTavernSessionFramesBeforeGenerate(sessionId) {
			const id = String(sessionId || "");
			if (!id || !tavernSessionFrameBeforeGenerate.size) return [];
			const matched = [];
			let maxTurn = -Infinity;
			for (const entry of tavernSessionFrameBeforeGenerate) {
				if (!entry.matches(id)) continue;
				const turn = typeof entry.turn === "function" ? entry.turn() : 0;
				if (turn > maxTurn) maxTurn = turn;
				matched.push({ entry: entry, turn: turn });
			}
			return matched.filter(function (item) { return item.turn === maxTurn; }).map(function (item) { return item.entry; });
		}
		function flushTavernSessionFramesBeforeGenerate(sessionId) {
			const entries = matchingTavernSessionFramesBeforeGenerate(sessionId);
			if (!entries.length) return Promise.resolve();
			const tasks = entries.map(function (entry) {
				return Promise.resolve().then(function () { return entry.flush(sessionId); });
			});
			return Promise.all(tasks).then(function () {});
		}

		// Owns document replacement, authenticated frame messages and their cleanup.
		// React only renders the visible/pending documents and controls lazy activation.
		function createTavernMessageFrameLifecycle(initial, options) {
			const hostWindow = options && options.window || window;
			const invoke = options && options.rpc || rpc;
			const configuredSlashExecutor = options && options.executeSlash;
			const invalidate = options && options.invalidate || function (sessionId) { liveTavernView.invalidate(sessionId); };
			const channels = new Map();
			const pendingBeforeGenerate = new Map();
            const generationOwners = new Set();
            function retireGenerations(document) {
                for (const task of pendingBeforeGenerate.values()) if (task.document === document) task.finish(new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.30ed288e") ?? "消息页面已更换，请重试发送")));
                if (!document?.generationJobs) return;
                for (const job of document.generationJobs.values()) void Promise.resolve().then(job.stop).catch(function () {});
                document.generationJobs.clear();
                generationOwners.delete(document);
            }
            async function frameCall(document, method, args, sessionId, preparationId) {
                const send = (name, payload) => preparationId
                    ? invoke("callOpeningRuntime", {id:preparationId, method:name, args:payload})
                    : invoke(name, payload, sessionId);
                if (method !== "generateTavernHelper" && method !== "generateTavernHelperRaw") return send(method, args);
                const generationId = String(args?.config?.generation_id || "dsh-frame-" + nextTavernFrameToken());
                const generationToken = String(args?.generationToken || nextTavernFrameToken());
                const jobs = document.generationJobs || (document.generationJobs = new Map());
                if (jobs.has(generationId)) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8b78d93a", { p0: generationId }) : ("生成编号正在使用: " + generationId)));
                const job = {stop:() => send("stopTavernHelperGeneration", {generationId, generationToken, pending:true})};
                jobs.set(generationId, job); generationOwners.add(document);
                try {
                    return await send(method, Object.assign({}, args, {generationToken,
                        config:Object.assign({}, args?.config || {}, {generation_id:generationId})}));
                } finally {
                    if (jobs.get(generationId) === job) jobs.delete(generationId);
                    if (!jobs.size) generationOwners.delete(document);
                }
            }
            const touchRelay = createTavernTouchRelay(hostWindow);
			const frameZoomReleases = new Map();
			const frameThemeReleases = new Map(); // --dsh-theme-* follow the host theme
			const frameStorageReleases = new Map(); // capabilities follow the document owner
			const frameModelFieldReleases = new Map();
			const frameSizeObservers = new Map();
            const sizingObservers = new Map();
			const frameVisibility = new Map();
			function unregisterLwbIframe(frame) {
				if (!frame) return;
				try { hostWindow.__dshStCompat?.lwb?.iframeBridge?.unregisterIframe?.(frame); } catch (_) {}
			}
			let props = initial;
			let frozenHelperContext = initial.helperContext;
			let helperContext = frozenHelperContext;
			let refreshRevision = 0;
			let runtimeTimer = null;
			let pendingRuntime = null;
			let listener = null;
			let lifetime = 0;
			let synchronizationKey = "";
			let lastTextAccent = null;
			let documentInputs = null;
			let cachedDocumentKey = "";
			let desired = createDocument();
			let visible = desired;
			let pending = null;
				let previewRelayFrame = null, releasePreviewRelay = null;
			let height = (props.openingPreview ? 160 : restoredTavernFrameHeight(visible.heightKey, visible.content));
			function documentKey() {
				const values = [props.sessionId, props.content, props.persistent === true ? 0 : props.turn, props.observeMvuView, props.runtimeReporting, props.persistent, props.trustedCardMode !== false, Boolean(props.helperContext), JSON.stringify(props.openingPreview), JSON.stringify(props.frameSizing), refreshRevision, props.helperContext?.frameStorageScope?.cardPath, props.helperContext?.chatId, props.hostSized === true];
				if (!documentInputs || values.some(function (value, index) { return value !== documentInputs[index]; })) {
					documentInputs = values;
                    const keyValues = values.slice();
                    keyValues[9] = tavernFrameSizing(props.content, props.frameSizing, props.persistent ? props.panelId : undefined);
					cachedDocumentKey = JSON.stringify(keyValues);
				}
				return cachedDocumentKey;
			}
			function createDocument() {
				const document = {
					key: documentKey(), token: nextTavernFrameToken(),
					helperContext: tavernFrameHelperContext(helperContext, props.turn), turn: props.turn,
					heightKey: tavernFrameHeightKey(props), content: props.content,
                    sizing: tavernFrameSizing(props.content, props.frameSizing, props.persistent ? props.panelId : undefined),
					sessionId: props.sessionId,
						trustedCardMode: props.trustedCardMode !== false, openingPreview: Boolean(props.openingPreview), refreshRequested: false, ready: false
				};
				document.storage = forkFrameStorage.capability({ sessionId: props.sessionId, cardPath: helperContext && helperContext.frameStorageScope && helperContext.frameStorageScope.cardPath }, hostWindow); // storage token is separate from helper tokens
				document.zoomCard = helperContext?.frameStorageScope?.cardPath || "";
				document.html = buildTavernFrameDocument({ frameTheme: forkFrameTheme.seed(hostWindow), frameZoom: forkFrameZoom.seed(document.zoomCard), frameStorage: document.storage, content: props.content, frameSizing: props.frameSizing, panelId: props.panelId, token: document.token, openingPreview: props.openingPreview, helperContext: tavernFrameHelperContext(helperContext, props.turn), trustedCardMode: props.trustedCardMode !== false, turn: props.turn, observeMvuView: props.observeMvuView, runtimeReporting: props.runtimeReporting, persistent: props.persistent, hostSized: props.hostSized === true, preserveInstance: props.preserveInstance, textColorsEnabled: tavernTextColorsEnabled(hostWindow), colorScheme: hostWindow.document?.body && typeof hostWindow.getComputedStyle === "function" ? currentTavernHostTheme(hostWindow).colorScheme : undefined });
				const channel = createTavernFrameContextChannel(document);
				const watchModelFields = document.trustedCardMode && Boolean(props.openingPreview?.runtime);
				// Stable callback identity preserves the per-document delta baseline.
				document.ref = function (node) {
                    const previousSizing = sizingObservers.get(document.token);
                    if (previousSizing) { previousSizing.stop(); sizingObservers.delete(document.token); }
                    const releaseZoom = frameZoomReleases.get(document.token);
                    if (releaseZoom) { releaseZoom(); frameZoomReleases.delete(document.token); }
                    if (node) frameZoomReleases.set(document.token, forkFrameZoom.register(node, document.token, document.zoomCard));
                    const releaseTheme = frameThemeReleases.get(document.token);
                    if (releaseTheme) { releaseTheme(); frameThemeReleases.delete(document.token); }
                    if (node) frameThemeReleases.set(document.token, forkFrameTheme.register(node, document.token, hostWindow));
                    const releaseStorage = frameStorageReleases.get(document.token); // revoke replaced/unmounted windows
                    if (releaseStorage) { releaseStorage(); frameStorageReleases.delete(document.token); }
                    if (node) frameStorageReleases.set(document.token, forkFrameStorage.register(node, document.storage));
                    const releaseModelFields = frameModelFieldReleases.get(document.token);
                    if (releaseModelFields) { releaseModelFields(); frameModelFieldReleases.delete(document.token); }
                    if (node && watchModelFields) {
                        const release = retainTavernHostModelFields(hostWindow);
                        if (release) frameModelFieldReleases.set(document.token, release);
                    }
                    const stopVisibility = frameVisibility.get(document.token);
                    if (stopVisibility) { stopVisibility(); frameVisibility.delete(document.token); }
                    const previous = frameSizeObservers.get(document.token);
                    if (previous) { previous.disconnect(); frameSizeObservers.delete(document.token); }
					touchRelay.stop();
                    const previousNode = channel.element();
                    if (previousNode && previousNode !== node) unregisterLwbIframe(previousNode);
                    if (node) node.__dshTavernSessionId = document.sessionId;
                    channel.attach(node);
                    if (node && typeof hostWindow.IntersectionObserver === "function") {
                        let nearby = true;
                        const sync = () => node.contentWindow?.postMessage({ type: "dsh-tavern-frame-measure-active", token: document.token,
                            active: nearby && hostWindow.document.visibilityState !== "hidden" }, "*");
                        const observer = new hostWindow.IntersectionObserver(entries => {
                            nearby = entries[entries.length - 1]?.isIntersecting === true;
                            sync();
                        }, { rootMargin: "240px 0px" });
                        observer.observe(node);
                        node.addEventListener("load", sync);
                        hostWindow.document.addEventListener("visibilitychange", sync);
                        const stop = () => {
                            observer.disconnect();
                            node.removeEventListener("load", sync);
                            hostWindow.document.removeEventListener("visibilitychange", sync);
                        };
                        stop.sync = sync;
                        frameVisibility.set(document.token, stop);
                    }
                    // Trusted cards may replace their document and lose our reporter,
                    // then resize frameElement directly. Observe outside that document.
                    if (node && !document.sizing && document.trustedCardMode && typeof hostWindow.MutationObserver === "function") {
                        const observer = new hostWindow.MutationObserver(function () {
                            if (channel.element() !== node || frameSizeObservers.get(document.token) !== observer) return;
                            const raw = String(node.style && node.style.height || "");
                            if (!/^\d+(?:\.\d+)?px$/.test(raw)) return;
                            const value = clampTavernFrameHeight(parseFloat(raw));
                            if (document.height === value && (document !== visible || height === value)) return;
                            document.height = value;
                            if (document === visible) { rememberHeight(document, value); publish(); }
                        });
                        frameSizeObservers.set(document.token, observer);
                        observer.observe(node, { attributes: true, attributeFilter: ["style"] });
                    }
					if (node) channels.set(document.token, channel);
                    if (node && document.sizing) sizingObservers.set(document.token, observeTavernFrameSizing(hostWindow, node, document.sizing, function (layout) {
                        document.layout = layout;
                        if (document.sizing.mode !== "content") applySizing(document, channel, layout.height);
                    }));
                    if (!node) { retireGenerations(document); channels.delete(document.token); }
						syncPreviewRelay();
				};
				return document;
			}
            function applySizing(document, channel, measured) {
                const config = document.sizing;
                const node = channel.element();
                if (config && (node === hostWindow.document?.fullscreenElement || node?.hasAttribute?.("data-dsh-tavern-expanded"))) return;
                const value = config ? tavernFrameSizingHeight(config, document.layout?.width || 0, document.layout?.available || hostWindow.innerHeight || 600, measured) : clampTavernFrameHeight(measured);
                const changed = document.height !== value;
                document.height = value;
                if (config) channel.element()?.contentWindow?.postMessage({ type: "dsh-tavern-frame-layout", token: document.token, scroll: config.mode === "content" && measured > value }, "*");
                if (document === visible && (changed || height !== value || (config && Math.abs(node?.clientHeight - value) > 1))) { rememberHeight(document, value); publish(); }
            }
			function snapshot() { return { visibleDocument: visible, pendingDocument: pending, height: height, ready: visible.ready === true }; }
			function syncPreviewRelay() {
				const frame = listener && visible.openingPreview && visible.trustedCardMode
					? channels.get(visible.token)?.element() : null;
				if (frame === previewRelayFrame) return;
				const release = releasePreviewRelay;
				previewRelayFrame = frame;
				releasePreviewRelay = frame ? installTavernPreviewHostEventRelay(hostWindow.document, frame) : null;
				if (release) release();
			}
			function publish() { syncPreviewRelay(); if (listener) listener(snapshot()); }
			function cancelRuntimeReport() {
				if (runtimeTimer !== null) hostWindow.clearTimeout(runtimeTimer);
				runtimeTimer = null;
				pendingRuntime = null;
			}
			function sendContext(document, mode) {
				const channel = document && channels.get(document.token);
				if (channel) channel.sync(tavernFrameHelperContext(helperContext, props.turn), props.turn, mode);
			}
			function sendTextColors(document, theme) {
				const body = hostWindow.document && hostWindow.document.body;
				if (!body || typeof hostWindow.getComputedStyle !== "function") return;
				const current = theme || currentTavernHostTheme(hostWindow), textColorOverrides = current.textColorOverrides;
                if (!document && textColorOverrides.quote + ":" + current.colorScheme === lastTextAccent) return;
                lastTextAccent = textColorOverrides.quote + ":" + current.colorScheme;
				channels.forEach(function (channel, token) {
					if (document && token !== document.token) return;
					const node = channel.element();
					if (node && node.contentWindow) node.contentWindow.postMessage({ type: "dsh-tavern-text-colors", token: token, enabled: tavernTextColorsEnabled(hostWindow), textColorOverrides: textColorOverrides, colorScheme: current.colorScheme }, "*");
				});
			}
			function reconcile() {
				if (desired.key === visible.key) {
					if (pending) { retireGenerations(pending); pending = null; publish(); }
				} else if (!pending || pending.key !== desired.key) {
					if (pending && pending !== desired) retireGenerations(pending);
                    pending = desired;
					publish();
				}
			}
			function update(next) {
				// A same-session chat or card switch also revokes frozen context and storage.
				const oldChatId = props.helperContext?.chatId, newChatId = next.helperContext?.chatId;
				const sessionChanged = props.sessionId !== next.sessionId
					|| props.helperContext?.frameStorageScope?.cardPath !== next.helperContext?.frameStorageScope?.cardPath
					|| (oldChatId && newChatId && oldChatId !== newChatId);
				if (sessionChanged || props.turn !== next.turn || props.partIndex !== next.partIndex) {
					for (const task of pendingBeforeGenerate.values()) task.finish(new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.e92f6e66") ?? "当前会话已变化，请重试发送")));
					lifetime++;
					cancelRuntimeReport();
				}
				props = next;
				if (sessionChanged || props.eager === true) frozenHelperContext = props.helperContext;
				helperContext = props.eager === true ? props.helperContext : frozenHelperContext;
				if (desired.key !== documentKey()) desired = createDocument();
				if (sessionChanged) {
					// Never keep an old conversation's page eligible for writes in a new one.
					frameZoomReleases.forEach(release => release()); frameZoomReleases.clear();
					frameThemeReleases.forEach(release => release()); frameThemeReleases.clear();
					frameStorageReleases.forEach(release => release()); frameStorageReleases.clear(); // session switch revokes old grants
					frameModelFieldReleases.forEach(release => release()); frameModelFieldReleases.clear();
                    for (const owner of Array.from(generationOwners)) retireGenerations(owner);
					for (const ch of channels.values()) unregisterLwbIframe(ch.element());
					channels.clear();
					visible = desired; pending = null;
					height = (props.openingPreview ? 160 : restoredTavernFrameHeight(visible.heightKey, visible.content));
					publish();
				} else reconcile();
				const contextKey = helperContext ? [helperContext.version, helperContext.stateRevision, helperContext.lifecycleRevision].map(function (value) { return String(Number(value) || 0); }).join(":") : "";
				const nextSynchronizationKey = visible.token + ":" + String(props.turn) + ":" + contextKey;
				// Height changes and parent rerenders must not rescan the message history.
				if (nextSynchronizationKey !== synchronizationKey) {
					synchronizationKey = nextSynchronizationKey;
					sendContext(visible);
				}
			}
			function rememberHeight(document, value) {
				height = value;
				try { hostWindow.sessionStorage.setItem(document.heightKey, value); } catch (_) {}
			}
            function submitOpening(document, text, playerName) {
                if (playerName) document.openingPlayerName = String(playerName);
                if (!listener || document !== visible || document.key !== desired.key || typeof props.onSubmitOpening !== "function") return Promise.reject(new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.5a77d492") ?? "开场预览已失效，请重新打开")));
                if (!document.openingSender) document.openingSender = createTavernFrameLifecycle(hostWindow).sender({
                    once: true,
                    valid: () => Boolean(listener) && document === visible && document.key === desired.key && typeof props.onSubmitOpening === "function",
                    stale: (globalThis.__dshTavernT?.("messageFrameLifecycle.5a77d492") ?? "开场预览已失效，请重新打开"),
                    submit: text => props.onSubmitOpening(text, document.openingPlayerName ? { playerName: document.openingPlayerName } : undefined)
                });
                return document.openingSender.send(text);
            }
            // A native tavern regex UI reads and writes #send_textarea in the host
            // document. In trusted mode that element exists here, so its value and
            // input events must reach the real composer draft.
            function composerApi() { return configuredSlashExecutor || props.executeSlash; }
            function writeComposerInput(text, sessionId) {
                const target = String(sessionId || props.sessionId || "");
                if (!target) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.762ce12a") ?? "当前界面无法写入输入框，请刷新页面后重试"));
                const api = composerApi();
                if (typeof api === "function") return api("/setinput " + String(text == null ? "" : text), target);
                throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.762ce12a") ?? "当前界面无法写入输入框，请刷新页面后重试"));
            }
            function readComposerInput(sessionId) {
                const target = String(sessionId || props.sessionId || "");
                const api = composerApi();
                if (!api || !target || typeof api.readInput !== "function") return "";
                try { return api.readInput(target); } catch (_) { return ""; }
            }
			function receive(event) {
				const data = event && event.data;
				const channel = data && channels.get(data.token);
				if (!channel || !channel.accepts(event)) return;
				const sourceDocument = visible.token === data.token ? visible : (pending && pending.token === data.token ? pending : null);
				if (!sourceDocument) return;
				if (data.type === "dsh-fork-font-wheel") {
					if (sourceDocument === visible) forkFrameZoom.adjust(sourceDocument.zoomCard, data, hostWindow);
					return;
				}
				if (data.type === "dsh-tavern-frame-before-generate-hook") {
					sourceDocument.hasBeforeGenerateHook = data.active === true;
					return;
				}
				if (data.type === "dsh-tavern-frame-before-generate-done") {
					const task = pendingBeforeGenerate.get(data.requestId);
					if (task?.document === sourceDocument) task.finish(data.ok === true ? null : new Error(data.error || (globalThis.__dshTavernT?.("messageFrameLifecycle.011dec98") ?? "生成前提示词未准备完成")));
					return;
				}
				const requestProps = props;
				const requestLifetime = lifetime;
				function current() { return lifetime === requestLifetime && channels.get(data.token) === channel && (visible === sourceDocument || pending === sourceDocument); }
				if (data.type === "dsh-tavern-embedded-image") { replyToTavernEmbeddedImage(event, current, hostWindow); return; }
				if (data.type === "dsh-tavern-status-stale" && props.persistent === true && sourceDocument.key === desired.key && !sourceDocument.refreshRequested) {
					sourceDocument.refreshRequested = true;
					refreshRevision++;
					desired = createDocument();
					reconcile();
					return;
				}
				if (data.type === "dsh-tavern-frame-ready") {
                    sourceDocument.ready = true;
                    forkFrameZoom.ready(data.token); // catch updates during document load
                    forkFrameTheme.ready(data.token);
                    frameVisibility.get(data.token)?.sync();
                    sizingObservers.get(data.token)?.schedule();
					sendTextColors(sourceDocument);
					sendContext(sourceDocument, "ready");
					if (sourceDocument === pending && pending.key === desired.key) {
						rememberHeight(pending, pending.height || (props.openingPreview ? 160 : restoredTavernFrameHeight(pending.heightKey, pending.content)));
						touchRelay.stop();
						retireGenerations(visible);
                        visible = pending; pending = null;
						publish();
					} else if (sourceDocument === visible) {
						publish();
					}
				} else if (data.type === "dsh-tavern-frame-touch-start" || data.type === "dsh-tavern-frame-scroll") {
                    if (sourceDocument === visible && channel.element()) touchRelay.receive(channel.element(), data.token, data);
				} else if (data.type === "dsh-tavern-frame-height") {
					if (!sourceDocument.sizing || sourceDocument.sizing.mode === "content") applySizing(sourceDocument, channel, data.height);
				} else if (data.type === "dsh-tavern-helper-context-request") {
					sendContext(sourceDocument, "snapshot");
				} else if (data.type === "dsh-tavern-mvu-view-used" && props.observeMvuView !== false && props.sessionId && props.turn > 0) {
					invoke("captureDisplayRuntime", { turn: props.turn, partIndex: props.partIndex, runtime: { capturedAt: Date.now(), mvuViewUsed: true } }, props.sessionId).then(function (result) {
						if (current() && result && result.captured === true) invalidate(requestProps.sessionId);
					}, function () {});
				} else if (data.type === "dsh-tavern-frame-runtime" && props.runtimeReporting !== false && props.sessionId && props.turn > 0) {
					pendingRuntime = Object.assign({}, data.runtime, { layout: Object.assign({}, data.runtime?.layout, {
                        availableHeight: sourceDocument.layout?.available, reason: sourceDocument.sizing?.mode === "content" ? "content" : sourceDocument.layout?.reason || "content",
                        mode: sourceDocument.sizing?.mode || "legacy", source: sourceDocument.sizing?.source || "legacy"
                    }) });
					if (runtimeTimer === null) runtimeTimer = hostWindow.setTimeout(function () {
						runtimeTimer = null;
						const runtime = pendingRuntime; pendingRuntime = null;
						if (current()) invoke("captureDisplayRuntime", { turn: requestProps.turn, partIndex: requestProps.partIndex, runtime: Object.assign({}, runtime, { panelId: requestProps.panelId || "", placement: requestProps.placement || (requestProps.persistent ? "sidebar" : "message") }) }, requestProps.sessionId).catch(function () {});
					}, 1000);
				} else if ((data.type === "dsh-tavern-opening-worldbook" || data.type === "dsh-tavern-opening-save" || data.type === "dsh-tavern-opening-read") && !props.sessionId && props.openingPreview) {
					void (async function () {
					try {
						if (sourceDocument.key !== desired.key) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.a545cb4c") ?? "开场预览已失效"));
						const preview = props.openingPreview;
						let result;
						if (data.type === "dsh-tavern-opening-read") {
							result = await invoke("getOpeningPreparation", { id: preview.preparationId });
						} else if (data.type === "dsh-tavern-opening-worldbook") {
							if (!preview.preparationId) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.4b81c4bc") ?? "开局草稿不存在"));
							result = await invoke("replaceOpeningWorldbook", { id: preview.preparationId, entries: data.entries, expectedEntries: data.expectedEntries });
						} else {
							openingPreviewSelection(preview, data.swipeId);
							result = preview.preparationId ? await invoke("saveOpeningSelection", { id: preview.preparationId, openingId: openingPreviewSelection(preview, data.swipeId) }) : { saved: true };
						}
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
					} catch (error) {
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
					}
					})();
				} else if (data.type === "dsh-tavern-opening-select" && !props.sessionId && props.openingPreview) {
					try {
						const openingId = openingPreviewSelection(props.openingPreview, data.swipeId);
						if (sourceDocument !== visible || sourceDocument.key !== desired.key || typeof props.onSelectOpening !== "function") throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.a545cb4c") ?? "开场预览已失效"));
						props.onSelectOpening(openingId);
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: true }, "*");
					} catch (error) {
						event.source.postMessage({ type: "dsh-tavern-opening-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
					}
				} else if (data.type === "dsh-tavern-helper-call" && !props.sessionId && props.openingPreview) {
					// The pending frame initializes its private draft before it becomes visible.
					if (sourceDocument.key !== desired.key) return;
                    // A card that only ever sends /send has no /trigger to come; its text
                    // still starts the game once the page is truly quiet (its persist ran),
                    // as /send does in SillyTavern: no call of this page still running and
                    // none for 2 s. Every call pauses the wait; the last one to settle re-arms it.
                    const fireOpeningFallback = function () {
                        sourceDocument.openingFallbackTimer = null;
                        if (!listener || sourceDocument !== visible || sourceDocument.openingCommandStarted || !sourceDocument.openingFallbackWanted) return;
                        sourceDocument.openingFallbackWanted = false;
                        const plan = (sourceDocument.openingCommandQueue || Promise.resolve()).then(function () {
                            return invoke("callOpeningRuntime", { id: props.openingPreview.preparationId,
                                method: "prepareOpeningCommand", args: { line: "/trigger",
                                    openingId: openingPreviewSelection(props.openingPreview, props.openingPreview.selectedIndex) } });
                        });
                        const started = plan.then(function (next) {
                            if (!next || next.deferred) return null;
                            if (!sourceDocument.openingCommandStarted) sourceDocument.openingCommandStarted = submitOpening(sourceDocument, next.input);
                            return sourceDocument.openingCommandStarted;
                        }).catch(function (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("messageFrameLifecycle.2857a370") ?? "开始游戏"), error); });
                        sourceDocument.openingCommandQueue = started.then(function () {}, function () {});
                    };
                    const settleOpeningCall = function () {
                        sourceDocument.openingCalls = Math.max(0, (sourceDocument.openingCalls || 0) - 1);
                        if (sourceDocument.openingCalls || !sourceDocument.openingFallbackWanted || sourceDocument.openingCommandStarted || !current()) return;
                        if (sourceDocument.openingFallbackTimer) hostWindow.clearTimeout(sourceDocument.openingFallbackTimer);
                        sourceDocument.openingFallbackTimer = hostWindow.setTimeout(fireOpeningFallback, 2000);
                    };
                    if (sourceDocument.openingFallbackTimer) { hostWindow.clearTimeout(sourceDocument.openingFallbackTimer); sourceDocument.openingFallbackTimer = null; }
                    sourceDocument.openingCalls = (sourceDocument.openingCalls || 0) + 1;
                    if (data.method === "triggerTavernSlash") {
                        // Only a pipe ending in /trigger starts the game. Scripts also query
                        // (/pass {{user}}) or notify (/echo); answer those without starting.
                        const line = String(data.args && data.args.line || "");
                        // A lone /send or /sys only prepares the text; the page has to
                        // stay mounted until the script saves its data and sends /trigger.
                        const preparesOnly = /^\/(send|sys)\s+[\s\S]+$/.test(line.trim()) && !/(?<!\\)\|(?=\s*\/)/.test(line);
                        if (!preparesOnly && !/(?:^|\|)\s*\/trigger(?:\s[^|]*)?\s*$/.test(line)) {
                            const query = /^\s*\/pass\s+([\s\S]*)$/.exec(line);
                            const resolveAvatar = typeof resolveTavernFrameAvatar === "function"
                                ? function (kind) { return resolveTavernFrameAvatar(kind, helperContext); }
                                : function () { return ""; };
                            const names = {
                                user: String(helperContext && helperContext.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你")),
                                char: String(helperContext && helperContext.characterName || (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色")),
                                useravatarpath: resolveAvatar("user"),
                                user_avatar: resolveAvatar("user"),
                                charavatarpath: resolveAvatar("char"),
                                char_avatar: resolveAvatar("char")
                            };
                            const result = query ? { pipe: query[1].replace(/{{\s*(user|char|userAvatarPath|charAvatarPath|user_avatar|char_avatar)\s*}}/gi, function (_, key) { return names[key.toLowerCase()]; }).replace(/{{[^{}]*}}/g, "") }
                                : /^\s*\/echo\b/.test(line) ? { pipe: "" } : null;
                            if (current()) event.source.postMessage(result
                                ? { type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }
                                : { type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: (globalThis.__dshTavernT?.("messageFrameLifecycle.dae232ac") ?? "开局准备页只执行 /send 文本、/sys 文本或以 /trigger 结束的开局命令") }, "*");
                            settleOpeningCall();
                            return;
                        }
                        // Calls arrive in the order the card makes them, so they queue
                        // behind each other; the draft keeps what a lone /send recorded.
                        const step = (sourceDocument.openingCommandQueue || Promise.resolve()).then(async function () {
                            if (!current() || sourceDocument !== visible) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.5a77d492") ?? "开场预览已失效，请重新打开"));
                            const plan = await invoke("callOpeningRuntime", { id: props.openingPreview.preparationId,
                                method: "prepareOpeningCommand", args: { line: line,
                                    userName: data.args && data.args.playerName,
                                    scriptStart: data.args && data.args.scriptStart,
                                    openingId: openingPreviewSelection(props.openingPreview, props.openingPreview.selectedIndex) } });
                            if (plan && plan.deferred) { sourceDocument.openingFallbackWanted = true; return { pipe: "", deferred: true }; }
                            sourceDocument.openingFallbackWanted = false;
                            if (!sourceDocument.openingCommandStarted) sourceDocument.openingCommandStarted = submitOpening(sourceDocument, plan.input, data.args && data.args.playerName);
                            return sourceDocument.openingCommandStarted;
                        }).catch(function (error) {
                            tavernErrorHub.report((globalThis.__dshTavernT?.("messageFrameLifecycle.2857a370") ?? "开始游戏"), error);
                            throw error;
                        });
                        sourceDocument.openingCommandQueue = step.then(function () {}, function () {});
                        step.then(function (result) {
                            if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
                        }, function (error) {
                            if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
                        }).finally(settleOpeningCall);
                        return;
                    }
					(data.method === "submitTavernHelperInput"
                        ? submitOpening(sourceDocument, data.args && data.args.text)
                        : frameCall(sourceDocument, data.method, data.args, undefined, requestProps.openingPreview.preparationId)).then(function (result) {
						if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
					}, function (error) {
						if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
					}).finally(settleOpeningCall);
				} else if (data.type === "dsh-tavern-helper-call" && props.sessionId) {
					if (data.method === "parseMvuMessage") {
						const revision = Number(helperContext?.lifecycleRevision || 0);
						Promise.resolve().then(function () {
							if (sourceDocument !== visible || !current() || typeof parseTavernMessageMvu !== "function") throw new Error((globalThis.__dshTavernT?.("common.505fc751") ?? "MVU 解析器尚未就绪"));
							if (data.args?.lifecycleRevision !== revision) throw new Error((globalThis.__dshTavernT?.("common.66c9ac5c") ?? "会话已变化，请重新读取变量"));
							return parseTavernMessageMvu(requestProps.sessionId, data.args?.message, data.args?.baseline, revision);
						}).then(function (result) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
						}, function (error) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
						});
						return;
					}
					const allowedMethods = new Set(["generateTavernHelper", "generateTavernHelperRaw", "stopTavernHelperGeneration", "stopAllTavernHelperGeneration", "createTavernHelperMessages", "deleteTavernHelperMessages", "updateTavernHelperPrompts", "updateTavernHelperVariables", "updateTavernHelperMessages", "getTavernHelperWorldbook", "replaceTavernHelperWorldbook", "patchTavernHelperWorldbook", "createTavernHelperWorldbook", "rebindTavernHelperWorldbooks", "syncTavernCustomMacros"]);
					if (data.method === "switchSessionOpening") {
						if (!current()) return;
						invoke(data.method, data.args, requestProps.sessionId).then(function (result) {
							tavernErrorHub.resolve((globalThis.__dshTavernT?.("common.8a862492") ?? "切换开场白"));
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result }, "*");
						}, function (error) {
							tavernErrorHub.report((globalThis.__dshTavernT?.("common.8a862492") ?? "切换开场白"), error);
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error.message || error) }, "*");
						}).finally(function () {
							invalidate(requestProps.sessionId);
							tavernStoryInputChanged(hostWindow, requestProps.sessionId);
						});
						return;
					}

					// window.DshCardFaces.faces(names): the card figures' transcript faces (bubbles.js bubbleCardFaceBlobs).
					if (data.method === "getCardFaces") {
						const names = Array.isArray(data.args && data.args.names) ? data.args.names.slice(0, 32).map(String) : [];
						bubbleCardFaceBlobs(props.sessionId, names).then(function (result) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }, "*");
						}, function (error) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error && error.message || error) }, "*");
						});
						return;
					}
					// window.DshCardAssets.asset(ref): an image of the card's own bound packs (cardFrameAssetBlob).
					if (data.method === "getCardAsset") {
						cardFrameAssetBlob(props.sessionId, data.args).then(function (result) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }, "*");
						}, function (error) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error && error.message || error) }, "*");
						});
						return;
					}
					if (data.method === "triggerTavernSlash") {
						const executeSlash = configuredSlashExecutor || requestProps.executeSlash;
						Promise.resolve().then(function () {
							if (typeof executeSlash !== "function") throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.44718f43") ?? "当前界面无法触发生成，请刷新页面后重试"));
							return executeSlash(String(data.args && data.args.line || ""), props.sessionId);
						}).then(function (result) {
							return invoke("getSession", {}, props.sessionId).then(function (snapshot) {
								const context = snapshot && snapshot.view && snapshot.view.tavernHelper;
								if (context) helperContext = context;
								return Object.assign({}, typeof result === "string" ? { pipe: result } : result || {}, context ? { context: tavernFrameHelperContext(context, props.turn) } : {});
							});
						}).then(function (result) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }, "*");
						}, function (error) {
							if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error && error.message || error), errorCode: String(error && error.code || "") }, "*");
						});
						return;
					}
                    if (!allowedMethods.has(data.method)) {
                        event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false,
                            error: (globalThis.__dshTavernT ? globalThis.__dshTavernT("messageFrameLifecycle.8d5e58f1", { p0: String(data.method || "") }) : ("当前消息不支持 Helper 方法: " + String(data.method || ""))), errorCode: "UNSUPPORTED_HELPER_METHOD" }, "*");
                        return;
                    }
					const args = Object.assign({}, data.args || {}, { sessionId: props.sessionId, expectedLifecycleRevision: Math.max(0, Number(helperContext && helperContext.lifecycleRevision) || 0) });
					const frameBaseline = data.method === "updateTavernHelperVariables" && args.option?.type === "message"
						&& args.contextBaseline?.displayFrameVersion === 1 ? args.contextBaseline : null;
					// The write belongs to the state the iframe read, even if a newer projection is in flight.
					if (frameBaseline) args.expectedLifecycleRevision = frameBaseline.lifecycleRevision;
					if (data.method === "createTavernHelperMessages") args.dispatchCreatedMessages = true;
					frameCall(sourceDocument, data.method, args, requestProps.sessionId).then(function (result) {
						if (!current()) return;
						if (frameBaseline) {
							const visibility = helperContext?.mvuVisibility;
							if (result.contextDelta?.message) result = { updated: result.updated, contextDelta: {
								...result.contextDelta, message: tavernFrameRow(result.contextDelta.message, visibility)
							} };
							else if (result.context) result = { updated: result.updated, stale: result.stale, displayFrameVersion: 1,
								context: tavernFrameHelperContext({ ...result.context, mvuVisibility: visibility }, requestProps.turn)
							};
							channel.rememberVariableReceipt(result);
							if (result.stale) invalidate(requestProps.sessionId);
						}
						event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: true, result: result }, "*");
						// idle sessions do not poll; a swipe/message write must refresh its displayed projection.
						if (current() && !(result && result.stale) && ["updateTavernHelperMessages", "createTavernHelperMessages", "deleteTavernHelperMessages", "createTavernHelperWorldbook", "rebindTavernHelperWorldbooks"].includes(data.method)) invalidate(requestProps.sessionId);
					}, function (error) {
						if (current()) event.source.postMessage({ type: "dsh-tavern-helper-response", token: data.token, requestId: data.requestId, ok: false, error: String(error && error.message || error) }, "*");
					});
				}
			}
			const beforeGenerateEntry = {
				turn: function () {
					return Number(visible && visible.turn) || 0;
				},
				matches: function (targetSessionId) {
					if (!listener || props.persistent === true || !props.sessionId || props.sessionId !== targetSessionId) return false;
					if (!visible || !visible.helperContext || !visible.hasBeforeGenerateHook) return false;
					const channel = channels.get(visible.token);
					const node = channel && channel.element();
					return Boolean(node && node.contentWindow);
				},
				flush: function (targetSessionId) {
					if (!beforeGenerateEntry.matches(targetSessionId)) return Promise.reject(new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.2f6ae04b") ?? "生成前消息页面已变化，请重试发送")));
					const document = visible;
					for (const task of pendingBeforeGenerate.values()) if (task.document === document) return task.promise;
					const channel = channels.get(visible.token);
					const target = channel.element().contentWindow;
					let task;
					const promise = new Promise(function (resolve, reject) {
						const requestId = "before-gen:" + nextTavernFrameToken();
						const timer = hostWindow.setTimeout(function () {
							task.finish(new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.68a51c28") ?? "等待生成前提示词超时，未发送消息，请重试")));
						}, 15000);
						task = { document, finish(error) {
							hostWindow.clearTimeout(timer);
							pendingBeforeGenerate.delete(requestId);
							if (error) reject(error); else resolve();
						} };
						pendingBeforeGenerate.set(requestId, task);
						try { target.postMessage({ type: "dsh-tavern-frame-before-generate", token: document.token, requestId: requestId }, "*"); }
						catch (error) { task.finish(error); }
					});
					task.promise = promise;
					return promise;
				}
			};
			return Object.freeze({
				update: update, snapshot: snapshot,
				start: function (onChange) {
					listener = onChange;
						syncPreviewRelay();
					tavernSessionFrameBeforeGenerate.add(beforeGenerateEntry);
					// Preview companions can import modules that append UI to the real host.
					// Give them the same lifetime cleanup as the conversation script runtime.
					const openingArtifacts = props.openingPreview && props.trustedCardMode !== false && hostWindow.document
						? createTavernHostArtifactScope({ document: hostWindow.document }) : null;
					hostWindow.addEventListener("message", receive);
                    const releaseComposer = props.trustedCardMode !== false && hostWindow.document
                        ? installFrameHostComposer(hostWindow.document, function (node) {
                            const channel = channels.get(visible.token);
                            return Boolean(listener && visible.key === desired.key && node && channel && channel.element() === node);
                        }, function (text) {
                            if (!listener || visible.key !== desired.key) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.be86ec97") ?? "卡片已失效，请重新打开"));
                            if (props.openingPreview) {
                                return submitOpening(visible, text);
                            }
                            const executeSlash = configuredSlashExecutor || props.executeSlash;
                            if (!props.sessionId || typeof executeSlash !== "function") throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.44718f43") ?? "当前界面无法触发生成，请刷新页面后重试"));
                            return executeSlash("/send " + text + "|/trigger", props.sessionId);
                        }, function (error) { tavernErrorHub.report((globalThis.__dshTavernT?.("messageFrameLifecycle.029cd5d0") ?? "填写输入框"), error); },
                        writeComposerInput, readComposerInput) : function () {};

					const unsubscribeTheme = hostWindow.document && typeof hostWindow.MutationObserver === "function"
						? subscribeTavernHostTheme(hostWindow, function (theme) { sendTextColors(null, theme); }) : null;
					return function () {
                        tavernSessionFrameBeforeGenerate.delete(beforeGenerateEntry);
                        pendingBeforeGenerate.forEach(function (task) { task.finish(new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.326fd4ce") ?? "消息页面已关闭，未发送消息"))); });
                        pendingBeforeGenerate.clear();
                        touchRelay.stop();
						releaseComposer();
						if (openingArtifacts) {
							for (const channel of channels.values()) {
								const frame = channel.element();
								if (frame) releaseTavernHostJQueryHandlers(hostWindow, frame.contentWindow);
							}
							openingArtifacts.dispose();
						}
						for (const channel of channels.values()) unregisterLwbIframe(channel.element());
						if (unsubscribeTheme) unsubscribeTheme();
                        frameSizeObservers.forEach(function (observer) { observer.disconnect(); });
                        frameSizeObservers.clear();
                        frameZoomReleases.forEach(release => release()); frameZoomReleases.clear();
                        frameThemeReleases.forEach(release => release()); frameThemeReleases.clear();
                        frameStorageReleases.forEach(release => release()); frameStorageReleases.clear(); // lifecycle disposal
                        frameModelFieldReleases.forEach(release => release()); frameModelFieldReleases.clear();
                        sizingObservers.forEach(observer => observer.stop());
                        sizingObservers.clear();
                        frameVisibility.forEach(stop => stop());
                        frameVisibility.clear();
                        for (const owner of Array.from(generationOwners)) retireGenerations(owner);
							listener = null; lifetime++;
							syncPreviewRelay();
						hostWindow.removeEventListener("message", receive);
						cancelRuntimeReport();
					};
				}
			});
		}

		// Own only placement, never iframe content or story state. moveBefore keeps
		// the browsing context alive; appendChild would silently reset form state.
		function createTavernPanelRegistry() {
			const entries = new Map(), listeners = new Set();
			let snapshot = [], activation = 0, reveal = null;
			function publish() { snapshot = Array.from(entries.values()); listeners.forEach(function (fn) { fn(); }); }
			function move(entry, target) {
				if (!target || entry.node.parentNode === target) return;
				if (typeof target.moveBefore !== "function") throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.dc2a8d88") ?? "当前浏览器不支持保留页面状态的移动，请在原消息中使用此面板。"));
				target.moveBefore(entry.node, null);
			}
			return {
				subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },
				inspect: function () { return snapshot; },
				register: function (entry) {
					entries.set(entry.id, entry); publish();
					return function () {
						if (entries.get(entry.id) !== entry) return;
						if (entry.node.parentNode !== entry.home && entry.home.isConnected) move(entry, entry.home);
						entries.delete(entry.id); publish();
					};
				},
				pin: function (id, pinned) {
					const entry = entries.get(id); if (!entry) throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.5769ff5e") ?? "面板尚未准备好，请稍后重试。"));
					if (typeof entry.home.moveBefore !== "function") throw new Error((globalThis.__dshTavernT?.("messageFrameLifecycle.dc2a8d88") ?? "当前浏览器不支持保留页面状态的移动，请在原消息中使用此面板。"));
					if (!pinned) move(entry, entry.home);
					entry.pinned = pinned; if (pinned) entry.activation = ++activation; publish();
					// The panel docks only where the status tab is mounted; bring that tab forward.
					if (pinned && reveal) reveal(entry.sessionId);
				},
				onPin: function (fn) { reveal = fn; return function () { if (reveal === fn) reveal = null; }; },
				dock: function (id, target) { const entry = entries.get(id); if (entry && entry.pinned) move(entry, target); },
				restore: function (id) { const entry = entries.get(id); if (entry && entry.home.isConnected) move(entry, entry.home); }
			};
		}
		const tavernPanelRegistry = createTavernPanelRegistry();

		// @include modules/frame-activation.js
		const enqueueTavernFrameActivation = createTavernFrameActivationQueue(window);

		// @include modules/retained-message-frames.js
        const tavernRetainedFrames = createRetainedTavernFrames({ window: window, retention: tavernSessionRetention,
            panels: tavernPanelRegistry, createLifecycle: function (props) { return createTavernMessageFrameLifecycle(props); } });
