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
    const owners = new WeakMap();
    const serialized = new Map();
    const settingsReads = new Map();
    const jsonAPI = w.JSON;
    const parse = jsonAPI?.parse;
    const stringify = jsonAPI?.stringify;
    const bookRef = book => typeof WeakRef === 'function' ? new WeakRef(book) : undefined;
    function rememberRecent(map, key, value) {
        map.delete(key);
        map.set(key, value);
        let chars = 0;
        for (const text of map.keys()) chars += text.length;
        while (map.size > 1 && (map.size > 16 || chars > 16 * 1024 * 1024)) {
            const oldest = map.keys().next().value;
            chars -= oldest.length;
            map.delete(oldest);
        }
    }
    // fetch receives a string, so retain identity at the JSON boundary. ST
    // reconstructs its settings envelope using the original extension object.
    // Leave the JSON itself unchanged, including strings copied by callers.
    function parseWithOwner(value, reviver) {
        const result = parse.call(this, value, reviver);
        const read = settingsReads.get(value);
        if (read && result && typeof result === 'object') {
            const owner = { read };
            owners.set(result, owner);
            if (result.extension_settings && typeof result.extension_settings === 'object') owners.set(result.extension_settings, owner);
        }
        return result;
    }
    function stringifyWithOwner(value, replacer, space) {
        const result = stringify.call(this, value, replacer, space);
        if (!value || typeof value !== 'object' || replacer != null || !result || result.length > 16 * 1024 * 1024) return result;
        // Do not invoke getters again after native JSON serialization.
        const data = Object.getOwnPropertyDescriptor(value, 'data')?.value;
        const book = data && typeof data === 'object' && Object.hasOwn(value, 'name')
            && (Object.hasOwn(data, 'entries') || Object.hasOwn(data, '_dshReadVersion')) ? data : null;
        const document = book || (typeof Object.getOwnPropertyDescriptor(value, '_dshReadVersion')?.value === 'string' ? value : null);
        if (document && !owners.has(document)) owners.set(document, book ? { book: bookRef(book) } : {});
        const extensions = book ? null : Object.getOwnPropertyDescriptor(value, 'extension_settings')?.value;
        const owner = book ? owners.get(book) : owners.get(value) || owners.get(extensions);
        if (owner) {
            const hinted = serialized.has(result) && serialized.get(result) !== owner ? null : owner;
            rememberRecent(serialized, result, hinted);
        }
        return result;
    }
    if (parse && stringify) {
        jsonAPI.parse = parseWithOwner;
        jsonAPI.stringify = stringifyWithOwner;
    }
    // The second half of a rename deletes by name alone. Keep the result of
    // this window's copy separate from any intervening reads of that name.
    const renames = new Map();
    const versionHeader = 'X-DSH-Read-Version';
    const receiptKey = (session, name, source) => JSON.stringify([session, name, source]);
    function currentBook(session, name) {
        let latest;
        for (const read of receipts.values()) {
            if (read.session === session && read.name === name) latest = read;
        }
        return latest;
    }
    function copySource(session, name, data) {
        const supplied = data?._dshReadVersion;
        if (typeof supplied !== 'string' || supplied.length > 4096) return;
        for (const read of receipts.values()) {
            if (session === read.session && read.name && read.version === supplied) return read.name === name ? undefined : read;
        }
        // Recover the logical name for evicted or imported receipts. The
        // server still authenticates it and resolves the actual read version.
        const encoded = /^[\da-f-]{36}~([\w-]+)~[\w-]{43}$/i.exec(supplied)?.[1];
        if (encoded && w.atob && w.TextDecoder) {
            try {
                const bytes = Uint8Array.from(w.atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
                const source = new w.TextDecoder().decode(bytes);
                if (source && source !== name) return { name: source, version: supplied };
            } catch (_) { /* the server handles unrecognized versions */ }
        }
    }

    function advanceBook(owner, save, read) {
        if (!save || owner?.save !== save || !read) return;
        const book = owner.book?.deref();
        if (!book) return;
        // Both native versions cache the submitted object by reference, then
        // clone on read. Advance only this exact object after its commit.
        try {
            if (Object.getOwnPropertyDescriptor(book, '_dshReadVersion')?.value !== save.version) return;
            Object.defineProperty(book, '_dshReadVersion', {
                value: read.version, enumerable: true, writable: true, configurable: true,
            });
        } catch (_) { /* frozen callers can still use the returned receipt */ }
    }

    function rememberRename(key, state) {
        renames.delete(key);
        renames.set(key, state);
        if (renames.size > 256) renames.delete(renames.keys().next().value);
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
                get() { replace(value); accept(value); return value; },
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
        const owner = serialized.get(init.body);
        serialized.delete(init.body);
        const owned = owner?.read?.session === session ? owner.read : undefined;
        let name = null, supplied, data;
        if (path === '/api/settings/save' && typeof init.body === 'string') {
            try { supplied = JSON.parse(init.body)?._dshReadVersion; } catch (_) { /* server validates */ }
        } else if (!settings) {
            if (typeof init.body !== 'string') return original.call(w, input, init);
            try {
                const body = JSON.parse(init.body);
                name = String(body.name || '').trim();
                data = body.data;
                supplied = path === '/api/worldinfo/delete' ? body._dshReadVersion : data?._dshReadVersion;
            } catch (_) { return original.call(w, input, init); }
        }
        const deleting = path === '/api/worldinfo/delete';
        const editing = path === '/api/worldinfo/edit';
        const reading = path === '/api/worldinfo/get';
        const renameKey = receiptKey(session, name);
        const explicitRename = deleting && (headers.get?.('X-DSH-Rename-Version') || headers['X-DSH-Rename-Version']);
        let rename = deleting && (supplied || explicitRename) ? undefined : renames.get(renameKey);
        if (deleting && !supplied && !explicitRename) {
            // A stale cached alias can present a different source in the
            // failed copy and the name-only delete. Require a fresh read
            // rather than letting another operation's receipt fill that gap.
            for (const failed of renames.values()) {
                if (failed === rename || failed.session !== session || failed.blocked || (!failed.failed && !failed.ambiguous)) continue;
                failed.blocked = true;
                rename ??= { session };
                rename.ambiguous = true;
                rememberRename(renameKey, rename);
                break;
            }
        }
        const reopening = reading && rename?.blocked;
        // Reads of the same name by other scripts must not replace an open
        // editor. Keep each edit chain under its original client token.
        const key = receiptKey(session, name, supplied);
        const prior = deleting || reading ? currentBook(session, name) : receipts.get(key);
        const source = editing && copySource(session, name, data);
        if (deleting && rename && (!rename.saved || rename.ambiguous)) {
            rename.blocked = true;
            const error = rename.ambiguous ? '存在多次另存操作，已保留原世界书，请重新读取后删除' : '另存失败，已保留原世界书，请重新读取';
            return Promise.resolve(new w.Response(JSON.stringify({ ok: false, error }), {
                status: 409, headers: { 'Content-Type': 'application/json; charset=utf-8' },
            }));
        }
        if (deleting && rename) {
            if (headers.set) headers.set('X-DSH-Rename-Version', rename.saved);
            else headers['X-DSH-Rename-Version'] = rename.saved;
        }
        if (editing && (source || !supplied)) {
            const id = source?.version || 'new';
            if (headers.set) headers.set('X-DSH-Copy-Version', id);
            else headers['X-DSH-Copy-Version'] = id;
        }
        const base = owned?.name === name && owned.version || (!editing && !supplied && prior?.version);
        if (base && !source) {
            if (headers.set) {
                if (!headers.has(versionHeader)) headers.set(versionHeader, base);
            } else headers[versionHeader] = base;
        }
        const save = editing && owner ? { version: supplied } : undefined;
        if (save) owner.save = save;
        let copy;
        if (source) {
            const from = receiptKey(session, source.name);
            const previous = renames.get(from);
            // The native delete names only the source. A second in-flight
            // copy cannot tell us which operation issued that delete.
            copy = { session, owner, save, ambiguous: Boolean(previous && !previous.blocked) };
            rememberRename(from, copy);
        }
        return Promise.resolve(original.call(w, input, init)).then(response => {
            // The native rename flow deletes the old name even after HTTP
            // errors. Only a successful copy may be followed by that delete.
            if (deleting && rename && !response.ok) rename.blocked = true;
            if (!response.ok) {
                if (copy) copy.failed = true;
                return response;
            }
            if (rename && renames.get(renameKey) === rename && (deleting || reopening)) {
                renames.delete(renameKey);
                if (deleting) advanceBook(rename.owner, rename.save, rename.target);
            }
            if (deleting) {
                for (const [id, read] of receipts) {
                    if (read.session === session && read.name === name) receipts.delete(id);
                }
            }
            const version = response.headers?.get?.(versionHeader);
            if (copy) copy.saved = version;
            if (!version) return response;
            function accept(settingsText) {
                const read = { session, name, version };
                if (settingsText) rememberRecent(settingsReads, settingsText, read);
                if (copy) copy.target = read;
                else if (editing) advanceBook(owner, save, read);
                else if (owner && owner.read === owned && path === '/api/settings/save') owner.read = read;
                // Object-free settings writes never acquire an editor's new
                // baseline. Explicit tokens and original objects still work.
                if (path === '/api/settings/save') return;
                if (settingsText && prior) {
                    // An untracked body gives us no way to select among reads.
                    // Identifiable editors can still save with their own receipt.
                    read.version = 'ambiguous-settings-editor';
                    rememberRecent(settingsReads, settingsText, { ...read, version });
                }
                const id = (reading || editing) ? receiptKey(session, name, version) : key;
                receipts.delete(id);
                if (receipts.size >= 256) receipts.delete(receipts.keys().next().value);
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
        Boolean(copySource(session, name, data));
    w.fetch = stCompatFetch;
    return function disposeStCompatHttpInterceptor() {
        if (w.fetch === stCompatFetch) w.fetch = original;
        if (jsonAPI?.parse === parseWithOwner) jsonAPI.parse = parse;
        if (jsonAPI?.stringify === stringifyWithOwner) jsonAPI.stringify = stringify;
    };
}
