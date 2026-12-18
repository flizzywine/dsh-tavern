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

    // ST rebuilds its settings payload and caches newly created books without
    // reading them back. Keep their receipts local to this window and session.
    const receipts = new Map();
    // The second half of a rename deletes by name alone. Keep the result of
    // this window's copy separate from any intervening reads of that name.
    const renames = new Map();
    const versionHeader = 'X-DSH-Read-Version';
    let retainedChars = 0;
    function drop(key) {
        retainedChars -= receipts.get(key)?.book?.length || 0;
        receipts.delete(key);
    }
    const receiptKey = (session, name, source) => JSON.stringify([session, name, source]);
    function currentBook(session, name) {
        let latest;
        for (const read of receipts.values()) {
            if (read.session === session && read.name === name) latest = read;
        }
        return latest;
    }
    // A newly created book has no read token. Match its JSON within this
    // window only. A match may request a copy, never authorize replacement.
    function bookKey(data) {
        return JSON.stringify(data, (_, value) => {
            if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
            const sorted = Object.create(null);
            for (const key of Object.keys(value).sort()) sorted[key] = value[key];
            return sorted;
        });
    }

    function copySource(session, name, data, key) {
        const supplied = data?._dshReadVersion;
        const prior = receipts.get(receiptKey(session, name, supplied));
        if (supplied && prior && (prior.version === supplied || prior.origin === supplied)) return;
        if (!supplied && !prior && key === '{"entries":{}}') return;
        for (const read of receipts.values()) {
            if (session !== read.session || read.name === name || !read.name) continue;
            if (supplied) {
                if (read.version === supplied || read.origin === supplied || (!prior && read.source === supplied)) return read;
            } else if (key && key === read.book) return read;
        }
    }

    // An editor and a clone may carry the same initial id. Only attach the
    // editor's newer receipt to its own payload. Keep no strong reference to
    // parsed books, and let clients that edit a copy from the start cache it.
    function trackBookRead(response, receipt) {
        if (typeof WeakRef !== 'function') return;
        const json = response.json.bind(response);
        response.json = async function () {
            const data = await json();
            if (data && typeof data === 'object') receipt.editor = new WeakRef(data);
            return data;
        };
    }

    // Native world list refreshes and settings reloads use exactly the same
    // request. Advance the editor only when the caller reads the settings.
    function trackSettingsRead(response, accept) {
        response.__dshTrackSettingsRead = wrapped => trackSettingsRead(wrapped, accept);
        const json = response.json.bind(response);
        response.json = async function () {
            const body = await json();
            if (typeof body?.settings !== 'string') return body;
            const value = body.settings;
            function replace(settings) {
                Object.defineProperty(body, 'settings', { value: settings, writable: true, enumerable: true, configurable: true });
            }
            Object.defineProperty(body, 'settings', {
                enumerable: true, configurable: true,
                get() { replace(value); accept(); return value; },
                set: replace,
            });
            return body;
        };
        return response;
    }

    function trackSave(path, input, init, sessionId) {
        const settings = path === '/api/settings/get' || path === '/api/settings/save';
        const headers = init.headers;
        const session = headers.get?.('X-DSH-Tavern-Session-Id') ?? sessionId;
        let name = null, supplied, data;
        if (path === '/api/settings/save' && typeof init.body === 'string') {
            try { supplied = JSON.parse(init.body)?._dshReadVersion; } catch (_) { /* server validates */ }
        } else if (!settings) {
            if (typeof init.body !== 'string') return original.call(w, input, init);
            try {
                const body = JSON.parse(init.body);
                name = String(body.name || '').trim();
                data = body.data;
                supplied = data?._dshReadVersion;
            } catch (_) { return original.call(w, input, init); }
        }
        const deleting = path === '/api/worldinfo/delete';
        const editing = path === '/api/worldinfo/edit';
        const reading = path === '/api/worldinfo/get';
        const renameKey = receiptKey(session, name);
        const rename = renames.get(renameKey);
        const reopening = reading && rename?.blocked;
        // Reads of the same name by other scripts must not replace an open
        // editor. Keep each edit chain under its original client token.
        const key = receiptKey(session, name, supplied);
        const prior = deleting || reading ? currentBook(session, name) : receipts.get(key);
        const activeSettings = settings && supplied && receipts.get(receiptKey(session, null));
        const book = editing && !supplied ? bookKey(data) : undefined;
        const source = editing && copySource(session, name, data, book);
        const editor = editing && supplied && !source && prior?.editor;
        let matches = false;
        if (editor) {
            try { matches = JSON.stringify(editor.deref()) === JSON.stringify(data); } catch (_) { /* detached */ }
        }
        const detached = editor && !matches;
        if (deleting && rename && !rename.saved) {
            rename.blocked = true;
            return Promise.resolve(new w.Response(JSON.stringify({ ok: false, error: '另存失败，已保留原世界书，请重新读取' }), {
                status: 409, headers: { 'Content-Type': 'application/json' },
            }));
        }
        if (deleting && rename) {
            if (headers.set) headers.set('X-DSH-Rename-Version', rename.saved);
            else headers['X-DSH-Rename-Version'] = rename.saved;
        }
        if (editing && (source || !supplied)) {
            const id = source?.origin || source?.version || 'new';
            if (headers.set) headers.set('X-DSH-Copy-Version', id);
            else headers['X-DSH-Copy-Version'] = id;
        }
        const continuing = deleting || path === '/api/settings/save' || (editing && prior?.written && supplied === prior.source);
        const base = detached ? prior.cloneVersion : continuing && prior?.version;
        if (base && !source) {
            if (headers.set) {
                if (!headers.has(versionHeader)) headers.set(versionHeader, base);
            } else headers[versionHeader] = base;
        }
        const copy = source && {};
        if (source) {
            const from = receiptKey(session, source.name);
            renames.delete(from);
            renames.set(from, copy);
            if (renames.size > 256) renames.delete(renames.keys().next().value);
        }
        return Promise.resolve(original.call(w, input, init)).then(response => {
            // The native rename flow deletes the old name even after HTTP
            // errors. Only a successful copy may be followed by that delete.
            if (deleting && rename && !response.ok) rename.blocked = true;
            if (!response.ok) return response;
            if (rename && renames.get(renameKey) === rename && (deleting || reopening)) {
                renames.delete(renameKey);
            }
            if (deleting) {
                for (const [id, read] of receipts) {
                    if (read.session === session && read.name === name) drop(id);
                }
            }
            const version = response.headers?.get?.(versionHeader);
            if (copy) copy.saved = version;
            if (!version) return response;
            if (detached) {
                prior.cloneVersion = version;
                return response;
            }
            function accept() {
                if (!reading && receipts.get(key) !== prior) return;
                const id = reading ? receiptKey(session, name, version) : key;
                const read = { session, name, version, source: reading ? version : supplied, written: editing, book };
                if (editing && supplied) read.origin = prior?.origin || prior?.version || version;
                if (matches) {
                    read.editor = editor;
                    read.cloneVersion = prior.cloneVersion;
                }
                if (activeSettings && (activeSettings.version === supplied || activeSettings.source === supplied)) {
                    activeSettings.source = supplied;
                    activeSettings.version = version;
                }
                if (reading) trackBookRead(response, read);
                drop(id);
                retainedChars += book?.length || 0;
                while (receipts.size && (receipts.size >= 256 || retainedChars > 16 * 1024 * 1024)) {
                    drop(receipts.keys().next().value);
                }
                receipts.set(id, read);
            }
            if (path === '/api/settings/get') return trackSettingsRead(response, accept);
            accept();
            return response;
        });
    }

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

        const track = pathname === '/api/settings/get' || pathname === '/api/settings/save'
            || pathname === '/api/worldinfo/get' || pathname === '/api/worldinfo/edit' || pathname === '/api/worldinfo/delete';
        const promise = track ? trackSave(pathname, input, nextInit, sessionId) : original.call(w, input, nextInit);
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
    stCompatFetch.__dshIsBookCopy = (session, name, data) =>
        Boolean(copySource(session, name, data, data?._dshReadVersion ? undefined : bookKey(data)));
    w.fetch = stCompatFetch;
    return function disposeStCompatHttpInterceptor() {
        if (w.fetch === stCompatFetch) w.fetch = original;
    };
}
