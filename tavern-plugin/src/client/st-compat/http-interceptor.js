// Client-side HTTP interceptor for the SillyTavern Virtual Backend gateway.
// Routes same-origin ST HTTP requests (/api/*, /proxy/*, /backgrounds/*, /characters/*,
// /User%20Avatars/*, /user/images/*, /user/files/*, /st-assets/*, /sprites/*, /thumbnail,
// /csrf-token, and deprecated legacy aliases) to DSH's ST Virtual Backend with the active
// session context header `X-DSH-Tavern-Session-Id`.
// Installed beneath `script-card-update.js` so whole-card update confirmation dialogs keep
// their existing UX while `merge-attributes` and all other ST routes flow smoothly to the server.

const ST_COMPAT_INTERCEPT_PREFIXES = [
    '/api/',
    '/proxy/',
    '/backgrounds/',
    '/characters/',
    '/User%20Avatars/',
    '/User Avatars/',
    '/user/images/',
    '/user/files/',
    '/st-assets/',
    '/sprites/',
    '/scripts/extensions/third-party/',
    '/listimgfiles/',
];

const ST_COMPAT_INTERCEPT_EXACT = new Set([
    '/csrf-token',
    '/thumbnail',
    '/version',
    '/createcharacter',
    '/renamecharacter',
    '/editcharacter',
    '/editcharacterattribute',
    '/v2/editcharacterattribute',
    '/deletecharacter',
    '/getcharacters',
    '/getonecharacter',
    '/getallchatsofcharacter',
    '/importcharacter',
    '/dupecharacter',
    '/exportcharacter',
    '/savechat',
    '/getchat',
    '/renamechat',
    '/delchat',
    '/exportchat',
    '/importgroupchat',
    '/importchat',
    '/getgroupchat',
    '/deletegroupchat',
    '/savegroupchat',
    '/getgroups',
    '/creategroup',
    '/editgroup',
    '/deletegroup',
    '/getworldinfo',
    '/deleteworldinfo',
    '/importworldinfo',
    '/editworldinfo',
    '/getstats',
    '/recreatestats',
    '/updatestats',
    '/getbackgrounds',
    '/delbackground',
    '/renamebackground',
    '/downloadbackground',
    '/savetheme',
    '/getuseravatars',
    '/deleteuseravatar',
    '/uploaduseravatar',
    '/deletequickreply',
    '/savequickreply',
    '/uploadimage',
    '/savemovingui',
]);

const ST_COMPAT_CARD_MUTATION_ROUTES = new Set([
    '/api/characters/merge-attributes',
    '/v2/editcharacterattribute',
    '/api/characters/edit-attribute',
    '/editcharacterattribute',
    '/api/characters/rename',
    '/renamecharacter',
    '/api/characters/edit-avatar',
    '/api/worldinfo/edit',
    '/editworldinfo',
    '/api/worldinfo/delete',
    '/deleteworldinfo',
]);

function isStCompatInterceptPath(pathname) {
    if (!pathname || typeof pathname !== 'string') return false;
    if (pathname === '/api/dsh-tavern' || pathname.startsWith('/api/dsh-tavern/')) return false;
    if (ST_COMPAT_INTERCEPT_EXACT.has(pathname)) return true;
    for (let i = 0; i < ST_COMPAT_INTERCEPT_PREFIXES.length; i++) {
        if (pathname.startsWith(ST_COMPAT_INTERCEPT_PREFIXES[i])) return true;
    }
    return false;
}

function mergeSessionHeader(w, existingHeaders, sessionId) {
    const HeadersCtor = w.Headers || globalThis.Headers;
    if (typeof HeadersCtor === 'function') {
        const headers = new HeadersCtor(existingHeaders || undefined);
        if (sessionId && !headers.has('X-DSH-Tavern-Session-Id')) {
            headers.set('X-DSH-Tavern-Session-Id', sessionId);
        }
        return headers;
    }
    const plain = Object.assign({}, existingHeaders || {});
    if (sessionId && !plain['X-DSH-Tavern-Session-Id'] && !plain['x-dsh-tavern-session-id']) {
        plain['X-DSH-Tavern-Session-Id'] = sessionId;
    }
    return plain;
}

function installStCompatHttpInterceptor({ window: w, onCardMutated = () => {} }) {
    const original = w.fetch;
    if (typeof original !== 'function') return function () {};

    function parseTargetUrl(input) {
        try {
            if (typeof input === 'string') return new w.URL(input, w.location.href);
            if (input instanceof w.URL) return input;
            if (input && typeof input.url === 'string') return new w.URL(input.url, w.location.href);
        } catch (_) {
            return null;
        }
        return null;
    }

    function stCompatFetch(input, init) {
        // 零分配快路径：DSH 原生高频接口与 blob/data URL 直接透传，跳过 URL 构造与路由表扫描。
        if (typeof input === 'string') {
            if (
                input.startsWith('/api/dsh-tavern/')
                || input === '/api/dsh-tavern'
                || input.startsWith('/api/dsh-asset-library/')
                || input.startsWith('blob:')
                || input.startsWith('data:')
            ) {
                return original.call(w, input, init);
            }
        }
        const url = parseTargetUrl(input);
        if (!url || url.protocol + url.host !== w.location.protocol + w.location.host) {
            return original.call(w, input, init);
        }
        let pathname = url.pathname;
        try { pathname = decodeURIComponent(pathname); } catch (_) { /* keep raw */ }
        if (!isStCompatInterceptPath(url.pathname) && !isStCompatInterceptPath(pathname)) {
            return original.call(w, input, init);
        }

        const sessionId = String(w.__dshTavernSelectedSessionId || '');
        const baseHeaders = (init && init.headers) || (input && typeof input === 'object' && !(input instanceof w.URL) ? input.headers : undefined);
        const nextInit = Object.assign({}, init || {}, {
            headers: mergeSessionHeader(w, baseHeaders, sessionId),
        });

        const promise = original.call(w, input, nextInit);
        if (sessionId && ST_COMPAT_CARD_MUTATION_ROUTES.has(pathname)) {
            return Promise.resolve(promise).then(function (response) {
                if (response && response.ok) {
                    try { onCardMutated(sessionId, pathname); } catch (_) { /* non-fatal */ }
                }
                return response;
            });
        }
        return promise;
    }

    stCompatFetch.__dshStCompatHttpInterceptor = true;
    w.fetch = stCompatFetch;
    return function disposeStCompatHttpInterceptor() {
        if (w.fetch === stCompatFetch) w.fetch = original;
    };
}
