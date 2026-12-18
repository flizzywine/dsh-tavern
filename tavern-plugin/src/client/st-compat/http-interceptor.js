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

// Native ST exports its cache, but its editor actions call module-local
// functions. Capture the direct caller when serializing a request body.
function nativeWorldInfoCall(w, stack) {
    const frames = String(stack || '').split('\n').filter(frame => /:\d+:\d+\)?$/.test(frame));
    function worldFrame(frame) {
        const match = /([a-z][\w+.-]*:\/\/[^\s()]+\/scripts\/world-info\.js(?:\?[^\s():]+)?):\d+:\d+/.exec(frame);
        if (!match) return;
        const script = new w.URL(match[1]);
        if (script.protocol !== w.location.protocol || script.host !== w.location.host) return;
        return { url: script.href, caller: frame.slice(0, match.index) };
    }
    const direct = worldFrame(frames[1]);
    if (!direct) return;
    const save = /\b_save\b/.test(direct.caller);
    const read = /\bloadWorldInfo\b/.test(direct.caller);
    const remove = /\bdeleteWorldInfo\b/.test(direct.caller);
    const rename = (save || remove) && frames.slice(2).some(frame => {
        const parent = worldFrame(frame);
        return parent?.url === direct.url && /\brenameWorldInfo\b/.test(parent.caller);
    });
    return { url: direct.url, rename, save, read, remove };
}

function installStCompatHttpInterceptor({
    window: w, onCardMutated = () => {},
    worldInfoCall = stack => nativeWorldInfoCall(w, stack),
    loadWorldInfoModule = url => import(url),
}) {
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
    function receiptName(version) {
        if (typeof version !== 'string' || version.length > 4096) return;
        const encoded = /^[\da-f-]{36}~([\w-]+)~[\w-]{43}$/i.exec(version)?.[1];
        if (!encoded || !w.atob || !w.TextDecoder) return;
        try {
            const bytes = Uint8Array.from(w.atob(encoded.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
            return new w.TextDecoder().decode(bytes);
        } catch (_) { /* the server handles unrecognized versions */ }
    }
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
        const object = value && typeof value === 'object';
        const exporting = object && w.event?.type === 'click' && w.event.target?.closest?.('#world_popup_export') &&
            receiptName(Object.getOwnPropertyDescriptor(value, '_dshReadVersion')?.value);
        const named = object && typeof Object.getOwnPropertyDescriptor(value, 'name')?.value === 'string';
        const native = (exporting || named) && worldInfoCall(new Error().stack);
        if (exporting && native) {
            const { _dshReadVersion, ...document } = value;
            return stringify.call(this, document, replacer, space);
        }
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
        const worldRequest = native?.save || native?.read || native?.remove;
        if (owner || worldRequest || serialized.has(result)) {
            const previous = serialized.get(result);
            const hint = serialized.has(result) && (previous?.owner !== owner || previous?.native || worldRequest)
                ? null : { owner, native: worldRequest ? native : undefined };
            rememberRecent(serialized, result, hint);
        }
        return result;
    }
    if (parse && stringify) {
        jsonAPI.parse = parseWithOwner;
        jsonAPI.stringify = stringifyWithOwner;
    }

    const nativeModules = new Map();
    function nativeWorldCache(url) {
        if (!nativeModules.has(url)) {
            nativeModules.set(url, Promise.resolve().then(() => loadWorldInfoModule(url)).then(module => module.worldInfoCache, () => undefined));
        }
        return nativeModules.get(url);
    }

    function detachCacheCopy(cache, name, book) {
        if (!(cache instanceof w.Map) || !book || Map.prototype.get.call(cache, name) !== book) return;
        let snapshot;
        try { snapshot = w.structuredClone(book); } catch (_) { return; }
        Map.prototype.set.call(cache, name, snapshot);
        return { cache, name, snapshot };
    }
    // The second half of a rename deletes by name alone. Keep the result of
    // this window's copy separate from any intervening reads of that name.
    const renames = new Map();
    const nativeRenames = new Map();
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
        const source = receiptName(supplied);
        if (source && source !== name) return { name: source, version: supplied };
    }

    function writeBookVersion(book, previous, version) {
        if (!book) return;
        // Both native versions cache the submitted object by reference, then
        // clone on read. Advance only this exact object after its commit.
        try {
            if (Object.getOwnPropertyDescriptor(book, '_dshReadVersion')?.value !== previous) return;
            Object.defineProperty(book, '_dshReadVersion', {
                value: version, enumerable: true, writable: true, configurable: true,
            });
        } catch (_) { /* frozen callers can still use the returned receipt */ }
    }

    function advanceBook(owner, save, read) {
        if (save && owner?.save === save && read) writeBookVersion(owner.book?.deref(), save.version, read.version);
    }

    function advanceCacheCopy(copy, previous, version) {
        if (copy && Map.prototype.get.call(copy.cache, copy.name) === copy.snapshot) writeBookVersion(copy.snapshot, previous, version);
    }

    function discardCacheCopy(copy) {
        if (copy && Map.prototype.get.call(copy.cache, copy.name) === copy.snapshot) Map.prototype.delete.call(copy.cache, copy.name);
    }

    function rememberRename(key, state) {
        renames.delete(key);
        renames.set(key, state);
        if (renames.size > 256) {
            for (const [old, pending] of renames) {
                if (old === key || pending.ambiguous) continue;
                renames.delete(old);
                break;
            }
        }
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

    async function trackSave(path, input, init, sessionId, captured, blocked) {
        const settings = path === '/api/settings/get' || path === '/api/settings/save';
        const headers = init.headers;
        const session = headers.get?.('X-DSH-Tavern-Session-Id') ?? sessionId;
        const hint = captured || serialized.get(init.body);
        const owner = hint?.owner;
        if (!captured) serialized.delete(init.body);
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
        const native = hint?.native;
        const nativeRename = native?.rename && (editing ? native.save : native.remove);
        const nativeDelete = deleting && native?.remove && !nativeRename;
        const renameKey = receiptKey(session, name);
        const explicitRename = deleting && (headers.get?.('X-DSH-Rename-Version') || headers['X-DSH-Rename-Version']);
        let rename = nativeRename ? nativeRenames.get(session)
            : nativeDelete || deleting && (supplied || explicitRename) ? undefined : renames.get(renameKey);
        if (deleting && !native?.remove && !supplied && !explicitRename) {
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
        const guardAtRequest = renames.get(renameKey);
        // Reads of the same name by other scripts must not replace an open
        // editor. Keep each edit chain under its original client token.
        const key = receiptKey(session, name, supplied);
        const prior = deleting || reading ? currentBook(session, name) : receipts.get(key);
        const source = editing && copySource(session, name, data);
        // Upstream's separate awaited save/delete calls expose no shared
        // operation ID. A lone rename can use its receipt. If another rename
        // overlaps, none of their name-only continuations can choose a receipt.
        if (deleting && nativeRename && rename && --rename.remaining === 0) nativeRenames.delete(session);
        if (deleting && (nativeRename && rename?.source !== name || rename && (!rename.saved || rename.ambiguous))) {
            if (rename) rename.blocked = true;
            const error = rename?.ambiguous ? '存在多次另存操作，已保留原世界书，请刷新页面后重新读取再删除' : '另存失败，已保留原世界书，请重新读取';
            return new w.Response(JSON.stringify({ ok: false, error }), {
                status: 409, headers: { 'Content-Type': 'application/json; charset=utf-8' },
            });
        }
        if (deleting && rename || editing && nativeRename) {
            const version = deleting ? rename.saved : source?.version || 'new';
            if (headers.set) headers.set('X-DSH-Rename-Version', version);
            else headers['X-DSH-Rename-Version'] = version;
        }
        if (editing && (source || !supplied)) {
            const id = source?.version || 'new';
            if (headers.set) headers.set('X-DSH-Copy-Version', id);
            else headers['X-DSH-Copy-Version'] = id;
        }
        let base = owned?.name === name && owned.version || (!editing && !supplied && prior?.version);
        if (nativeDelete && !explicitRename && !supplied && !nativeRenames.has(session)) {
            const cache = await nativeWorldCache(native.url);
            base = cache?.get(name)?._dshReadVersion || base;
            if (headers.set) headers.set('X-DSH-World-Delete', 'confirmed');
            else headers['X-DSH-World-Delete'] = 'confirmed';
        }
        if (deleting && (nativeRename || rename)) base = undefined;
        if (base && !source) {
            if (headers.set) {
                if (!headers.has(versionHeader)) headers.set(versionHeader, base);
            } else headers[versionHeader] = base;
        }
        const save = editing && owner ? { version: supplied } : undefined;
        if (save) owner.save = save;
        let copy;
        if (editing && nativeRename) {
            copy = nativeRenames.get(session);
            if (copy) {
                copy.remaining++;
                copy.ambiguous = true;
            } else {
                copy = { remaining: 1, source: source?.name };
                nativeRenames.set(session, copy);
            }
        } else if (source && !native?.save) {
            const from = receiptKey(session, source.name);
            const previous = renames.get(from);
            // The native delete names only the source. A second in-flight
            // copy cannot tell us which operation issued that delete.
            const overlap = Boolean(previous && (previous.overlap || !previous.blocked));
            copy = { session, owner, save, ambiguous: overlap, overlap };
            rememberRename(from, copy);
        }
        const cacheCopy = source && native?.save
            ? detachCacheCopy(await nativeWorldCache(native.url), name, owner?.book?.deref())
            : undefined;
        const response = blocked ? new w.Response(JSON.stringify({
            ok: false, error: '待提交或绑定的世界书须随人物卡更新，已保留原世界书',
        }), { status: 409, headers: { 'Content-Type': 'application/json; charset=utf-8' } }) : original.call(w, input, init);
        return Promise.resolve(response).then(response => {
            // The native rename flow deletes the old name even after HTTP
            // errors. Only a successful copy may be followed by that delete.
            if (deleting && rename && !response.ok) rename.blocked = true;
            if (!response.ok) {
                if (copy) copy.failed = true;
                discardCacheCopy(cacheCopy);
                return response;
            }
            if (deleting && rename && renames.get(renameKey) === rename) {
                renames.delete(renameKey);
                advanceBook(rename.owner, rename.save, rename.target);
            }
            if (deleting) {
                if (renames.get(renameKey) === guardAtRequest) renames.delete(renameKey);
                for (const [id, read] of receipts) {
                    if (read.session === session && read.name === name) receipts.delete(id);
                }
            }
            const version = response.headers?.get?.(versionHeader);
            if (copy && !copy.ambiguous) copy.saved = version;
            if (!version) return response;
            function accept(settingsText) {
                const read = { session, name, version };
                if (settingsText) rememberRecent(settingsReads, settingsText, read);
                if (cacheCopy) advanceCacheCopy(cacheCopy, supplied, version);
                if (copy) copy.target = read;
                else if (editing && !source) advanceBook(owner, save, read);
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
        }, error => {
            // The upstream await rejects and never starts the delete step.
            if (nativeRename && editing && --copy.remaining === 0 && nativeRenames.get(session) === copy) nativeRenames.delete(session);
            discardCacheCopy(cacheCopy);
            throw error;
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

    function intercept(input, init, captured, blocked, capturedSession) {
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

        const sessionId = capturedSession ?? String(w.__dshTavernSelectedSessionId || '');
        const baseHeaders = (init && init.headers) || (input && typeof input === 'object' && !(input instanceof w.URL) ? input.headers : undefined);
        const nextInit = Object.assign({}, init || {}, {
            headers: mergeSessionHeader(w, baseHeaders, sessionId),
        });

        const track = pathname === '/api/settings/get' || pathname === '/api/settings/save'
            || pathname === '/api/worldinfo/get' || pathname === '/api/worldinfo/edit' || pathname === '/api/worldinfo/delete';
        const promise = track ? trackSave(pathname, input, nextInit, sessionId, captured, blocked) : original.call(w, input, nextInit);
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

    function stCompatFetch(input, init) {
        return intercept(input, init);
    }

    stCompatFetch.__dshStCompatHttpInterceptor = true;
    stCompatFetch.__dshCaptureWorldInfoRequest = (input, init) => {
        const hint = serialized.get(init?.body);
        if (!hint?.native) return;
        serialized.delete(init.body);
        const sessionId = String(w.__dshTavernSelectedSessionId || '');
        return {
            rename: hint.native.rename,
            sourceName: (session, name, data) => copySource(session, name, data)?.name,
            forward: blocked => intercept(input, init, hint, blocked, sessionId),
        };
    };
    stCompatFetch.__dshIsBookCopy = (session, name, data) =>
        Boolean(copySource(session, name, data));
    w.fetch = stCompatFetch;
    return function disposeStCompatHttpInterceptor() {
        if (w.fetch === stCompatFetch) w.fetch = original;
        if (jsonAPI?.parse === parseWithOwner) jsonAPI.parse = parse;
        if (jsonAPI?.stringify === stringifyWithOwner) jsonAPI.stringify = stringify;
    };
}
