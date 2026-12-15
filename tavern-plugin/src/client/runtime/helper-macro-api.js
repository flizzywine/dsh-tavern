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
        return String(input ?? '').replace(/{{\s*(user|char|lastMessageId|messageId|userAvatarPath|charAvatarPath|user_avatar|char_avatar)\s*}}|<(user|char)>/gi, function (_match, name, legacy) {
            switch ((name || legacy).toLowerCase()) {
                case 'user': return String((typeof state.chatVariables?.playerName === 'string' && state.chatVariables.playerName.trim()) || state.playerName || (globalThis.__dshTavernT?.("common.5630b886") ?? "你"));
                case 'char': return String(options.character_name ?? state.characterName ?? state.character?.name ?? (globalThis.__dshTavernT?.("common.6b26695e") ?? "角色"));
                case 'useravatarpath':
                case 'user_avatar': return resolveAvatarUrl('user', state, options);
                case 'charavatarpath':
                case 'char_avatar': return resolveAvatarUrl('char', state, options);
                case 'lastmessageid': return String(window.getLastMessageId?.() ?? -1);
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
    };
    // Correctly spelled convenience alias; the historical public name is kept.
    window.substituteMacros = window.substitudeMacros;
    const helper = window.TavernHelper || (window.TavernHelper = {});
    for (const name of ['substitudeMacros', 'substituteMacros']) Object.defineProperty(helper, name, {
        enumerable: true, configurable: true, get: () => window[name], set: value => {window[name] = value;}
    });
}
