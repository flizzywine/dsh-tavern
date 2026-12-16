// Read-only macro emulation. Do not execute write/eval/random macros merely
// because a card asks to format text or inspect a slash-command result.
function installTavernHelperMacroApi({window, context}) {
    function readPath(value, path) {
        const parts = [];
        String(path).replace(/[^.[\]]+|\[(?:(["'])((?:(?!\1)[^\\]|\\.)*)\1|([^\]]+))\]/g,
            function (token, quote, quoted, unquoted) { parts.push(quote ? quoted.replace(/\\([\\"'])/g, '$1') : unquoted === undefined ? token : unquoted); });
        for (const part of parts) {
            if (['__proto__', 'constructor', 'prototype'].includes(part) || value == null || !Object.prototype.hasOwnProperty.call(Object(value), part)) return undefined;
            value = value[part];
        }
        return value;
    }
    function publicValue(value, seen = new WeakSet()) {
        if (!value || typeof value !== 'object') return value;
        if (seen.has(value)) return null;
        seen.add(value);
        const result = Array.isArray(value) ? value.map(item => publicValue(item, seen))
            : Object.fromEntries(Object.entries(value).filter(([key]) => !key.startsWith('$')).map(([key, item]) => [key, publicValue(item, seen)]));
        seen.delete(value);
        return result;
    }
    function asText(value) {
        if (value === undefined || value === null) return '';
        if (typeof value === 'object') { try { return JSON.stringify(value); } catch (_) { return ''; } }
        return String(value);
    }
    const DEFAULT_AVATAR_URL = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2232%22%20fill%3D%22%23d8dee9%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2224%22%20r%3D%2211%22%20fill%3D%22%238896ab%22%2F%3E%3Cpath%20d%3D%22M14%2054c2-11%2010-16%2018-16s16%205%2018%2016%22%20fill%3D%22%238896ab%22%2F%3E%3C%2Fsvg%3E';
    function validAvatarUrl(value) {
        if (typeof value !== 'string') return '';
        const trimmed = value.trim();
        if (!trimmed || trimmed.toLowerCase() === 'none' || trimmed.includes('{{')) return '';
        return /^(?:\/|https?:\/\/|data:|blob:)/i.test(trimmed) ? trimmed : '';
    }
    function readStContext() {
        try {
            return window.SillyTavern && typeof window.SillyTavern.getContext === 'function' ? window.SillyTavern.getContext() : null;
        } catch (_) { return null; }
    }
    function resolveAvatarUrl(kind, state, options) {
        const stCtx = readStContext();
        const candidates = kind === 'user'
            ? [
                options.userAvatarPath, options.userAvatar, options.user_avatar,
                state.userAvatarPath, state.userAvatar, state.user_avatar,
                state.playerPersona?.avatarUrl, state.playerPersona?.avatar,
                stCtx?.userAvatar, stCtx?.user_avatar, stCtx?.powerUserSettings?.persona_avatar,
                window.user_avatar
            ]
            : [
                options.charAvatarPath, options.charAvatar, options.characterAvatar, options.char_avatar,
                state.charAvatarPath, state.characterAvatar, state.charAvatar, state.char_avatar,
                state.character?.avatarUrl, state.character?.imageUrl, state.character?.avatar,
                stCtx?.characterAvatar, stCtx?.charAvatar,
                window.char_avatar
            ];
        for (const candidate of candidates) {
            const valid = validAvatarUrl(candidate);
            if (valid) return valid;
        }
        return DEFAULT_AVATAR_URL;
    }
    window.substitudeMacros = function (input, options = {}) {
        const state = context() || {};
        const id = options.message_id === undefined ? window.getCurrentMessageId?.() : options.message_id;
        const userName = String((typeof state.chatVariables?.playerName === 'string' && state.chatVariables.playerName.trim()) || state.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你"));
        const charName = String(options.character_name ?? state.characterName ?? state.character?.name ?? (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"));
        const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const pad2 = n => String(n).padStart(2, '0');
        const stCtx = readStContext();
        const now = (options.now && typeof options.now.getTime === 'function' && Number.isFinite(options.now.getTime()))
            ? new Date(options.now.getTime())
            : (typeof options.now === 'number' && Number.isFinite(options.now) ? new Date(options.now) : new Date());
        function messageContext() {
            const raw = Array.isArray(state.messages) ? state.messages : (typeof window.getChatMessages === 'function' ? window.getChatMessages() : null);
            const list = Array.isArray(raw) ? raw : [];
            let lastMessage = '', lastUserMessage = '', lastCharMessage = '';
            let lastMessageId = list.length ? -1 : (window.getLastMessageId?.() ?? -1);
            let currentSwipeId = 1, lastSwipeId = 1;
            let lastUserMessageId = -1, lastCharMessageId = -1, firstIncludedMessageId = -1, firstDisplayedMessageId = -1;
            for (let i = 0; i < list.length; i += 1) {
                const row = list[i];
                if (!row || row.stub === true || row.hidden === true || row.tavernHidden === true || row.is_hidden === true || row.regenerationDiscarded === true) continue;
                const msgId = Number.isSafeInteger(row.message_id) && row.message_id >= 0 ? row.message_id : i;
                const count = Array.isArray(row.swipes) && row.swipes.length ? row.swipes.length : 1;
                const selected = Number(row.swipeId ?? row.swipe_id);
                const swipe = Number.isSafeInteger(selected) ? Math.max(0, Math.min(count - 1, selected)) : 0;
                const choice = Array.isArray(row.swipes) && typeof row.swipes[swipe] === 'string' ? row.swipes[swipe] : undefined;
                const body = Array.isArray(row.content) ? row.content.filter(item => item?.type === 'text').map(item => item.text).join('\n') : row.content;
                const text = row.bodyEdit?.role === 'user' && typeof row.text === 'string' ? row.text
                    : String(choice ?? row.sourceText ?? row.text ?? row.message ?? row.mes ?? body ?? '');
                if (row.placeholder === true && !text.trim()) continue;
                if (firstDisplayedMessageId < 0) firstDisplayedMessageId = msgId;
                if (firstIncludedMessageId < 0) firstIncludedMessageId = msgId;
                const role = row.role === 'tavern-helper' ? row.tavernRole || 'assistant'
                    : row.role || (row.is_system === true ? 'system' : row.is_user === true ? 'user' : row.is_user === false ? 'assistant' : undefined);
                lastMessage = text;
                lastMessageId = msgId;
                if (role === 'user') { lastUserMessage = text; lastUserMessageId = msgId; }
                else if (role === 'assistant' || role === 'char') {
                    lastCharMessage = text; lastCharMessageId = msgId;
                    currentSwipeId = swipe + 1; lastSwipeId = count;
                }
            }
            return { lastMessage, lastUserMessage, lastCharMessage, lastMessageId, lastUserMessageId, lastCharMessageId, firstIncludedMessageId, firstDisplayedMessageId, currentSwipeId, lastSwipeId };
        }
        let msgs = null;
        const getMsgs = () => msgs || (msgs = messageContext());
        function formatUtcOffsetTime(spec) {
            const match = String(spec || '').trim().match(/^(?:utc)?\s*([+-])\s*(\d+(?:\.\d+)?)(?::(\d{2}))?$/i);
            if (!match) return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
            const minutes = (match[1] === '-' ? -1 : 1) * (Math.round(Number(match[2]) * 60) + (match[3] ? Number(match[3]) : 0));
            const shifted = new Date(now.getTime() + minutes * 60000);
            return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
        }
        const stripped = String(input ?? '').replace(/\{\{\s*\/\/[^{}]*\}\}/g, '');
        const expanded = stripped.replace(/{{\s*space(?:\s*(?:::|:|\s)\s*(\d+))?\s*}}/gi, function (_m, count) {
            const n = count === undefined ? 1 : Math.max(0, Math.min(100, Math.trunc(Number(count) || 0)));
            return ' '.repeat(n);
        }).replace(/{{\s*noop(?:\s*::[^{}]*)?\s*}}/gi, '')
            .replace(/{{\s*time(?:_|\s*::?\s*)(UTC[+-]\d+(?::\d+)?)\s*}}/gi, function (_m, offset) {
                return formatUtcOffsetTime(offset);
            }).replace(/{{\s*(user|char|group|groupNotMuted|charIfNotGroup|notChar|description|personality|scenario|persona|mesExamples|mesExamplesRaw|lastMessage|lastUserMessage|lastCharMessage|lastMessageId|lastUserMessageId|lastCharMessageId|firstIncludedMessageId|firstDisplayedMessageId|currentSwipeId|lastSwipeId|messageId|userAvatarPath|charAvatarPath|user_avatar|char_avatar|newline|time|date|weekday|isotime|isodate)\s*}}|<(user|char|bot|group|charIfNotGroup)>/gi, function (_match, name, legacy) {
            switch ((name || legacy).toLowerCase()) {
                case 'user':
                case 'notchar': return userName;
                case 'char':
                case 'bot':
                case 'charifnotgroup': return charName;
                case 'group':
                case 'groupnotmuted': return String(options.group || state.group || charName);
                case 'description': return String(options.description ?? state.character?.description ?? '');
                case 'personality': return String(options.personality ?? state.character?.personality ?? '');
                case 'scenario': return String(options.scenario ?? state.character?.scenario ?? '');
                case 'persona': return String(options.persona ?? state.playerPersona?.description ?? state.personaDescription ?? stCtx?.powerUserSettings?.persona_description ?? '');
                case 'mesexamples':
                case 'mesexamplesraw': return String(options.mes_example ?? state.character?.mes_example ?? '');
                case 'lastmessage': return getMsgs().lastMessage;
                case 'lastusermessage': return getMsgs().lastUserMessage;
                case 'lastcharmessage': return getMsgs().lastCharMessage;
                case 'useravatarpath':
                case 'user_avatar': return resolveAvatarUrl('user', state, options);
                case 'charavatarpath':
                case 'char_avatar': return resolveAvatarUrl('char', state, options);
                case 'lastmessageid': return String(getMsgs().lastMessageId ?? -1);
                case 'lastusermessageid': return String(getMsgs().lastUserMessageId ?? -1);
                case 'lastcharmessageid': return String(getMsgs().lastCharMessageId ?? -1);
                case 'firstincludedmessageid': return String(getMsgs().firstIncludedMessageId ?? -1);
                case 'firstdisplayedmessageid': return String(getMsgs().firstDisplayedMessageId ?? -1);
                case 'currentswipeid': return String(getMsgs().currentSwipeId);
                case 'lastswipeid': return String(getMsgs().lastSwipeId);
                case 'newline': return '\n';
                case 'time':
                case 'isotime': return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
                case 'date': return `${MONTH_NAMES[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
                case 'weekday': return WEEKDAY_NAMES[now.getDay()];
                case 'isodate': return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
                default: return String(id ?? -1);
            }
        }).replace(/{{\s*(getvar|getglobalvar|get_(message|chat|character|global)_variable)\s*::\s*([^{}]*?)\s*}}/gi,
            function (_match, command, scope, path) {
                const type = scope?.toLowerCase() || (command.toLowerCase() === 'getglobalvar' ? 'global' : 'chat');
                const option = type === 'message' ? {type, message_id: id} : {type};
                const table = window.getVariables(option);
                const value = readPath(table, path);
                return asText(scope ? publicValue(value) : value);
            });
        return expanded.replace(/(?:\r?\n)*{{\s*trim\s*}}(?:\r?\n)*/gi, '');
    };
    // Correctly spelled convenience alias; the historical public name is kept.
    window.substituteMacros = window.substitudeMacros;
    const helper = window.TavernHelper || (window.TavernHelper = {});
    for (const name of ['substitudeMacros', 'substituteMacros']) Object.defineProperty(helper, name, {
        enumerable: true, configurable: true, get: () => window[name], set: value => {window[name] = value;}
    });
}
