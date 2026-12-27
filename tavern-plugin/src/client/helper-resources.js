// Full card data remains synchronous at the legacy API boundary. Merely opening
// a conversation or bootstrapping its scripts does not invoke this reader.
function createTavernResourceReader(options) {
    const cache = new Map(), pending = new Map();
    function url(access) {
        const target = new URL('/api/dsh-tavern/session-resource', document.baseURI);
        target.searchParams.set('cap', access.token);
        return target.href;
    }
    function accept(access, result) {
        if (!result || result.kind !== access.kind || result.revision !== access.revision || !Object.prototype.hasOwnProperty.call(result, 'value')) throw new Error((globalThis.__dshTavernT?.("helperResources.8d7ffd86") ?? "人物卡资源版本不匹配，请刷新会话"));
        cache.set(access.token, result.value);
        while (cache.size > 4) cache.delete(cache.keys().next().value);
        return result.value;
    }
    function read(access) {
        if (cache.has(access.token)) return cache.get(access.token);
        if (options && options.request) return accept(access, options.request(access));
        // The sandboxed worker uses its existing read-only pipe. Synchronous
        // jsdom XHR would require launching a child process.
        if (typeof globalThis.__dshTavernReadResource === 'function') return accept(access, globalThis.__dshTavernReadResource(access.token));
        const xhr = new XMLHttpRequest();
        xhr.open('GET', url(access), false);
        xhr.send();
        if (xhr.status !== 200) throw new Error((globalThis.__dshTavernT?.("helperResources.b38e0409") ?? "人物卡资源读取失败，请刷新会话后重试"));
        return accept(access, JSON.parse(xhr.responseText));
    }
    async function readAsync(access) {
        if (cache.has(access.token)) return cache.get(access.token);
        if (pending.has(access.token)) return pending.get(access.token);
        const task = Promise.resolve().then(async function () {
            if (options && options.requestAsync) return accept(access, await options.requestAsync(access));
            const response = await fetch(url(access));
            if (!response.ok) throw new Error((globalThis.__dshTavernT?.("helperResources.8f336f59") ?? "世界书读取失败，请刷新会话后重试"));
            return accept(access, await response.json());
        }).finally(function () { pending.delete(access.token); });
        pending.set(access.token, task);
        return task;
    }
    function characterScripts(character, access) {
        if (access) return read(access);
        const extensions = character?.extensions;
        if (Array.isArray(extensions?.tavern_helper?.scripts)) return extensions.tavern_helper.scripts;
        return (Array.isArray(extensions?.TavernHelper_scripts) ? extensions.TavernHelper_scripts : []).map(entry => {
            if (entry?.type !== 'script' || !entry.value || typeof entry.value !== 'object' || Array.isArray(entry.value)) return entry;
            return { ...entry.value, type: entry.type,
                enabled: entry.enabled !== false && entry.disabled !== true && entry.value.enabled !== false && entry.value.disabled !== true };
        });
    }
    function exposeCharacterScripts(character, access) {
        if (!character) return character;
        const source = character.data || character;
        const extensions = source.extensions;
        if (!access && !Array.isArray(extensions?.TavernHelper_scripts)) return character;
        let scripts;
        for (const target of new Set([character, source])) {
            target.extensions = { ...target.extensions };
            const helper = target.extensions.tavern_helper = { ...target.extensions.tavern_helper };
            // Direct property access is synchronous. Generic role copies, JSON and
            // virtual DOM mirrors must not fetch or ship a multi-megabyte script tree.
            Object.defineProperty(helper, 'scripts', {
                configurable: true,
                get() { return scripts ??= structuredClone(characterScripts({ extensions }, access)); },
                set(value) { scripts = value; }
            });
        }
        return character;
    }
    return { read, readAsync, characterScripts, exposeCharacterScripts };
}
