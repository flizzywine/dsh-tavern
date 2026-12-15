// Shared synchronous public API semantics for script and message iframes.
// Keep factories self-contained: the document builders serialize their source.
function installTavernHelperContext({window, facade, context, readChat, readExtensionSettings = () => context().extensionSettings}) {
    function chatId() { return String(context().chatId || ''); }
    function userName() {
        const current = context();
        const custom = typeof current.chatVariables?.playerName === 'string' ? current.chatVariables.playerName.trim() : '';
        return String(custom || current.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你"));
    }
    let source, chat;
    function readMessageChat() {
        const messages = context().messages || [];
        if (messages === source) return chat;
        source = messages;
        chat = new Array(messages.length);
        for (let id = 0; id < messages.length; id++) {
            Object.defineProperty(chat, id, { enumerable: true, get() {
                // Only an indexed read of an old floor loads it from the host.
                // A held view cannot accidentally read a different conversation.
                const row = context().messages === messages
                    ? window.getChatMessages(id)[0] : structuredClone(messages[id]);
                if (!row) return undefined;
                return { ...row.pluginData, ...row, mes: String(row.message || ''),
                    is_user: row.role === 'user', variables: row.swipes_data || [] };
            } });
        }
        return chat;
    }
    const events = { on: 'eventOn', once: 'eventOnce', off: 'eventOff', removeListener: 'eventOff',
        makeFirst: 'eventMakeFirst', makeLast: 'eventMakeLast', emit: 'eventEmit' };
    const eventSource = Object.fromEntries(Object.entries(events).map(([key, name]) =>
        [key, (...args) => window[name](...args)]));
    Object.defineProperties(facade, {
        chatId: { enumerable: true, get: chatId },
        name1: { enumerable: true, get: userName },
        name2: { enumerable: true, get: () => String(context().characterName || (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色")) },
        TavernHelper: { enumerable: true, configurable: true, get: () => window.TavernHelper },
        eventTypes: { enumerable: true, get: () => window.tavern_events },
        event_types: { enumerable: true, get: () => window.tavern_events }
    });
    if (!Object.hasOwn(facade, 'chat')) Object.defineProperty(facade, 'chat', {
        enumerable: true, get: readChat || readMessageChat
    });
    const extensionPromptTypes = Object.freeze({ NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 });
    const extensionPromptRoles = Object.freeze({ SYSTEM: 0, USER: 1, ASSISTANT: 2 });
    const extensionPrompts = Object.create(null);
    function setExtensionPrompt(key, value, position, depth, scan, role, filter) {
        const id = String(key ?? '');
        if (!id) return;
        const text = value == null ? '' : String(value);
        if (!text) {
            delete extensionPrompts[id];
            if (typeof window.uninjectPrompts === 'function') window.uninjectPrompts([id]);
            return;
        }
        const isNone = position === 'none' || position === extensionPromptTypes.NONE;
        const mappedPosition = isNone ? 'none' : 'in_chat';
        const stPosition = isNone ? extensionPromptTypes.NONE
            : (position === 'in_chat' ? extensionPromptTypes.IN_CHAT
                : (typeof position === 'number' && Number.isFinite(position) ? position : extensionPromptTypes.IN_PROMPT));
        const defaultDepth = stPosition === extensionPromptTypes.IN_CHAT ? 4 : 0;
        const rawDepth = depth === undefined || depth === null ? defaultDepth : Number(depth);
        const normalizedDepth = Number.isFinite(rawDepth) ? Math.max(0, Math.trunc(rawDepth)) : defaultDepth;
        const roleName = role === extensionPromptRoles.USER || role === 'user' ? 'user'
            : (role === extensionPromptRoles.ASSISTANT || role === 'assistant' ? 'assistant' : 'system');
        const stRole = roleName === 'user' ? extensionPromptRoles.USER
            : (roleName === 'assistant' ? extensionPromptRoles.ASSISTANT : extensionPromptRoles.SYSTEM);
        const shouldScan = Boolean(scan);
        const entry = { id, content: text, position: mappedPosition, role: roleName, depth: normalizedDepth, should_scan: shouldScan };
        if (filter !== undefined && filter !== null) entry.filter = filter;
        if (typeof window.injectPrompts === 'function') window.injectPrompts([entry]);
        extensionPrompts[id] = { identifier: id, value: text, position: stPosition, depth: normalizedDepth, scan: shouldScan, role: stRole };
    }
    facade.getCurrentChatId = chatId;
    facade.getWorldInfoNames = () => typeof window.getWorldbookNames === 'function' ? window.getWorldbookNames() : [];
    facade.getContext = () => facade;
    facade.eventSource = eventSource;
    facade.extensionPrompts = extensionPrompts;
    facade.extension_prompt_types = extensionPromptTypes;
    facade.extension_prompt_roles = extensionPromptRoles;
    facade.setExtensionPrompt = setExtensionPrompt;
    if (typeof window.setExtensionPrompt !== 'function') window.setExtensionPrompt = setExtensionPrompt;
    if (typeof window.getUserName !== 'function') window.getUserName = userName;
    if (window.TavernHelper && typeof window.TavernHelper.getUserName !== 'function') {
        Object.defineProperty(window.TavernHelper, 'getUserName', {
            configurable: true, enumerable: true,
            get: () => window.getUserName,
            set: value => { window.getUserName = value; }
        });
    }
    if (!window.extension_prompt_types) window.extension_prompt_types = extensionPromptTypes;
    if (!window.extension_prompt_roles) window.extension_prompt_roles = extensionPromptRoles;
    window.getContext = () => window.SillyTavern.getContext();
    window.EjsTemplate = Object.freeze({
        getFeatures: () => ({
            enabled: true, generate_enabled: true, render_enabled: true,
            ...structuredClone(readExtensionSettings()?.EjsTemplate || {})
        })
    });
}

function isCurrentTavernHelperContext(current, incoming) {
    if (incoming.chatId && current.chatId && incoming.chatId !== current.chatId) return false;
    const next = Number(incoming.lifecycleRevision || 0), previous = Number(current.lifecycleRevision || 0);
    return next > previous || next === previous && Number(incoming.stateRevision || 0) >= Number(current.stateRevision || 0);
}

// Which floor's variables a Helper reader gets for floor `id`. Floors at the end
// of the chat that have no variables of their own yet (the reply is still being
// generated, or it failed or was cancelled before it was saved) read the latest
// floor that has them: the values the new floor starts from once it is saved.
// Every other floor reads its own, even when they are empty.
function tavernHelperVariablesFloor(messages, id) {
    const rows = Array.isArray(messages) ? messages : [];
    function own(row) {
        if (!row || row.stub === true) return false;
        if (Array.isArray(row.swipes_data)) return row.swipes_data[Math.max(0, Number(row.swipe_id) || 0)] !== undefined;
        return Boolean(row.variables) && typeof row.variables === 'object' && Object.keys(row.variables).length > 0;
    }
    if (!Number.isInteger(id) || id < 0 || id >= rows.length || own(rows[id])) return id;
    for (let next = id + 1; next < rows.length; next++) if (own(rows[next])) return id;
    for (let previous = id - 1; previous >= 0; previous--) {
        const row = rows[previous];
        if (!row || row.stub === true) return id;
        if (own(row)) return previous;
    }
    return id;
}

function createTavernHelperMessageWriter({context, copy, request}) {
    return async function (patches) {
        const {chatId, lifecycleRevision} = context();
        const result = await request('updateTavernHelperMessages', {messages: copy(patches || [])});
        const current = context();
        if (result?.stale || chatId !== current.chatId || lifecycleRevision !== current.lifecycleRevision) {
            throw Object.assign(new Error((globalThis.__dshTavernT?.("helperPublicApi.dc52c144") ?? "聊天已变化，请重新读取消息")), {code: 'TAVERN_HELPER_STALE'});
        }
        if (result?.updated !== true) throw new Error((globalThis.__dshTavernT?.("helperPublicApi.213ae3c1") ?? "消息修改未保存"));
        return result;
    };
}

function createTavernHelperMessageCreator({context, copy, request, emitSent, scope = () => ""}) {
    const retries = new Map();
    return async function (messages, options) {
        const {chatId, lifecycleRevision} = context();
        const args = {messages: copy(Array.isArray(messages) ? messages : []),
            option: copy(options && typeof options === "object" ? options : {})};
        const key = JSON.stringify([chatId, lifecycleRevision, scope(), args]);
        const attempt = retries.get(key) || {id: Date.now().toString(36) + "-" + Math.random().toString(36).slice(2), sent: 0};
        retries.delete(key);
        const current = () => chatId === context().chatId && lifecycleRevision === context().lifecycleRevision;
        try {
            // Once the executor has its receipt, resume its remaining callbacks
            // locally. The host independently resumes publishing/dispatching.
            const result = attempt.receipt || await request("createTavernHelperMessages", {...args, operationId: attempt.id});
            if (result?.stale || !current()) {
                throw Object.assign(new Error((globalThis.__dshTavernT?.("helperPublicApi.dc52c144") ?? "聊天已变化，请重新读取消息")), {code: "TAVERN_HELPER_STALE"});
            }
            if (result?.completionError) {
                throw Object.assign(new Error(result.completionError), {code: "TAVERN_HELPER_MESSAGES_SAVED",
                    messageIds: result.targets.map(target => target.messageId)});
            }
            if (!emitSent || !result?.targets?.length) return;
            const ids = result.targets.map(target => target.messageId);
            attempt.receipt = {targets: result.targets, userMessageIds: result.userMessageIds ||
                ids.filter(id => context().messages[id]?.role === "user")};
            const sent = attempt.receipt.userMessageIds;
            while (attempt.sent < sent.length) {
                if (!current()) throw Object.assign(new Error((globalThis.__dshTavernT?.("helperPublicApi.dc52c144") ?? "聊天已变化，请重新读取消息")), {code: "TAVERN_HELPER_STALE"});
                await emitSent(sent[attempt.sent]);
                attempt.sent++;
            }
        } catch (error) {
            if (!current() || error?.code === "TAVERN_HELPER_STALE") throw error;
            retries.set(key, attempt);
            if (retries.size > 16) retries.delete(retries.keys().next().value);
            if (!attempt.receipt) throw error;
            throw Object.assign(new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("helperPublicApi.a809848f", { p0: String(error?.message || error) }) : ("消息已保存，发送事件未完成：" + String(error?.message || error))), {cause: error}),
                {code: "TAVERN_HELPER_MESSAGES_SAVED", messageIds: attempt.receipt.targets.map(target => target.messageId)});
        }
    };
}

function createTavernHelperMessageReader(options) {
    return function (target, settings) {
        const state = options.context(), count = (state.messages || []).length;
        if (!count) return [];
        const current = options.currentId();
        const raw = target === undefined || target === null ? String(current) : String(target)
            .replace(/{{\s*lastMessageId\s*}}/gi, String(count - 1));
        const match = /^(-?\d+)(?:-(-?\d+))?$/.exec(raw.trim());
        if (!match) return [];
        const normalize = value => Math.max(0, Math.min(count - 1, value < 0 ? count + value : value));
        const start = normalize(Number(match[1])), end = normalize(Number(match[2] ?? match[1]));
        const selected = [], filter = settings || {};
        const customPlayerName = typeof state.chatVariables?.playerName === 'string' ? state.chatVariables.playerName.trim() : '';
        const userName = customPlayerName || state.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你");
        const charName = state.characterName || state.character?.name || '';
        const resolveIdentity = text => String(text ?? '').replace(/<(user|char)>/gi, (token, kind) => kind.toLowerCase() === 'user' ? userName : (charName || token));
        for (let id = Math.min(start, end); id <= Math.max(start, end); id++) {
            const source = options.readMessage(id);
            if (!source) continue;
            if (filter.role && filter.role !== 'all' && source.role !== filter.role) continue;
            const hidden = source.is_hidden === true;
            if (filter.hide_state === 'hidden' && !hidden || filter.hide_state === 'unhidden' && hidden) continue;
            const row = options.copy(source);
            const swipe = Number(row.swipe_id) || 0;
            row.name = row.name || (row.role === 'user' ? userName : charName || (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"));
            row.is_hidden = hidden;
            row.swipe_id = swipe;
            row.swipes = (Array.isArray(row.swipes) && row.swipes.length ? row.swipes : [String(row.message || '')]).map(resolveIdentity);
            row.swipes_data = row.swipes.map((_, index) => options.copy(row.swipes_data?.[index] ?? (index === swipe ? row.variables : undefined) ?? {}));
            row.swipes_info = row.swipes.map((_, index) => options.copy(row.swipes_info?.[index] ?? row.pluginData?.swipe_info?.[index] ?? (index === swipe ? row.extra ?? row.pluginData?.extra : undefined) ?? {}));
            row.message = resolveIdentity(row.message ?? row.swipes[swipe] ?? '');
            row.data = options.copy(row.swipes_data[swipe] || row.variables || {});
            row.extra = options.copy(row.swipes_info[swipe] || {});
            // Retain the existing DSH fields as aliases. Both upstream overloads
            // can read their required fields, without breaking older card scripts.
            selected.push(row);
        }
        return selected;
    };
}

function installTavernHelperUtilities(target) {
    target.getIframeName = function () {
        if (target.name) return String(target.name);
        return typeof target.getScriptId === 'function' ? 'TH-script--' + target.getScriptName() + '--' + target.getScriptId() : '';
    };
    target.getMessageId = function (iframeName) {
        // Official IDs end in a timestamp; DSH uses a per-document token.
        const match = /^TH-message--(\d+)--[^\s]+$/.exec(String(iframeName));
        if (!match) throw new Error((globalThis.__dshTavernT ? globalThis.__dshTavernT("helperPublicApi.0815ee5e", { p0: String(iframeName) }) : ('不是有效的消息 iframe 名称: ' + String(iframeName))));
        return Number(match[1]);
    };
    target.errorCatched = function (factory) {
        return function () {
            function fail(error) {
                try {
                    if (target.toastr && typeof target.toastr.error === 'function') target.toastr.error(String(error?.message || error));
                    else target.console?.error(error);
                } catch (_) { /* Reporting must never replace the caller's error. */ }
                throw error;
            }
            try {
                const result = factory.apply(this, arguments);
                return result && typeof result.then === 'function' ? Promise.resolve(result).catch(fail) : result;
            } catch (error) { return fail(error); }
        };
    };
    target.retrieveDisplayedMessage = function (messageId) {
        const found = [], id = Number(messageId);
        if (!Number.isSafeInteger(id) || id < 0) return target.jQuery ? target.jQuery() : [];
        try {
            // Trusted scripts reach the displayed message itself, as in SillyTavern.
            const host = target.parent, session = target.frameElement && target.frameElement.__dshTavernSessionId;
            if (host && host !== target && typeof host.__dshTavernScriptLayers === 'function') {
                for (const layer of host.__dshTavernScriptLayers(session, id)) found.push(layer);
                if (found.length) return target.jQuery ? target.jQuery(found) : found;
            }
        } catch (_) { /* Sandboxed frames cannot reach the host page. */ }
        try {
            if (target.getIframeName().startsWith('TH-message--') && target.getMessageId(target.name) === id) found.push(target.document.body);
            else {
                const session = target.frameElement && target.frameElement.__dshTavernSessionId;
                if (session) for (const frame of target.parent.document.querySelectorAll('iframe.dsh-tavern-message-frame')) {
                    if (frame.__dshTavernSessionId !== session || frame.isConnected === false || frame.getAttribute('aria-hidden') === 'true' || frame.closest('[hidden]')) continue;
                    try {
                        if (target.getMessageId(frame.contentWindow.name) === id && frame.contentDocument?.body) found.push(frame.contentDocument.body);
                    } catch (_) { /* Isolated and cross-origin frames remain inaccessible. */ }
                }
            }
        } catch (_) { /* Parent DOM access is available only in trusted mode. */ }
        return target.jQuery ? target.jQuery(found) : found;
    };
}
