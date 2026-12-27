// Serialized into both execution environments. Native operations keep their host
// transaction boundaries; unsupported library management uses a scoped local
// compatibility library, rather than pretending to mutate native DSH resources.
function installTavernHelperCompatibilityApi({ window: w, context, request, installPromptApi, tavernEvents, resources }) {
    if (w.__dshTavernHelperCompatibility) return w.__dshTavernHelperCompatibility.refresh();
    const copy = value => {
        if (value === undefined) return undefined;
        try { return w.structuredClone ? w.structuredClone(value) : JSON.parse(JSON.stringify(value)); }
        catch (_) { return JSON.parse(JSON.stringify(value)); }
    };
    const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    const list = value => Array.isArray(value) ? value : [];
    const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
    const state = () => context?.() || {};
    const api = w.TavernHelper || (w.TavernHelper = {});
    const modes = Object.create(null), exported = new Set(Object.keys(api));
    const storageKey = () => 'dsh-tavern-helper-library:' + String(state().chatId || state().character?.path || state().characterName || 'preview');
    const stores = new Map();
    function library() {
        const key = storageKey();
        if (!stores.has(key)) {
            let saved;
            try { saved = JSON.parse(w.localStorage?.getItem(key) || '{}'); } catch (_) {}
            const store = Object.assign(Object.create(null), object(saved));
            for (const name of ['books', 'hostBooks', 'characters', 'personas', 'presets', 'bindings', 'variables', 'scripts', 'audio', 'files', 'regexes']) {
                store[name] = Object.assign(Object.create(null), object(store[name]));
            }
            stores.set(key, store);
        }
        return stores.get(key);
    }
    function save() {
        try { w.localStorage?.setItem(storageKey(), JSON.stringify(library())); } catch (_) { /* Memory fallback also works in storage-disabled frames. */ }
    }
    function expose(name, fn, mode = 'local', replace = false) {
        const previous = w[name];
        if (typeof previous === 'function' && !replace) { modes[name] = 'native'; }
        else {
            Object.defineProperty(w, name, { configurable: true, enumerable: true, writable: true, value: fn });
            modes[name] = mode;
        }
        Object.defineProperty(api, name, { configurable: true, enumerable: true, get: () => w[name], set: value => { w[name] = value; } });
        exported.add(name);
    }
    function constant(name, value) {
        if (w[name] === undefined) Object.defineProperty(w, name, { configurable: true, writable: true, value });
        Object.defineProperty(api, name, { configurable: true, enumerable: true, get: () => w[name], set: next => { w[name] = next; } });
        exported.add(name);
    }
    function update(current, updater, write) {
        const next = typeof updater === 'function' ? updater(copy(current)) : current;
        const finish = value => write(value === undefined ? current : value);
        return next && typeof next.then === 'function' ? next.then(finish) : finish(next);
    }
    function response(value, status = 200) {
        const text = typeof value === 'string' ? value : JSON.stringify(value);
        if (typeof w.Response === 'function') return new w.Response(text, { status, headers: { 'Content-Type': 'application/json' } });
        return { ok: status >= 200 && status < 300, status, text: async () => text,
            json: async () => JSON.parse(text), clone: () => response(value, status) };
    }
    function warn(name) {
        if (modes[name] !== 'unsupported') w.console?.warn?.((globalThis.__dshTavernT ? globalThis.__dshTavernT("helperCompatApi.5f4d963e", { p0: name }) : ('[TavernHelper] ' + name + ': 当前宿主使用兼容返回值')));
        modes[name] = 'unsupported';
    }
    const uuid = () => w.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const n = Math.floor(Math.random() * 16); return (c === 'x' ? n : (n & 3) | 8).toString(16);
    });

    // The current merged book keeps using the native versioned read/write path.
    // Additional named books and bindings are kept in the compatibility library.
    const nativeBooks = Object.fromEntries(['getWorldbook', 'getWorldbookNames', 'updateWorldbookWith', 'replaceWorldbook', 'getCharWorldbookNames', 'createWorldbookEntries', 'deleteWorldbookEntries'].map(name => [name, w[name]]));
    const nativeLegacy = Object.fromEntries(['getLorebookEntries', 'setLorebookEntries', 'createLorebookEntries', 'deleteLorebookEntries'].map(name => [name, w[name]]));
    const nativeBookName = () => state().worldbook?.name || null;
    const bookKey = name => String(name === 'current' ? nativeBookName() || 'current' : name || nativeBookName() || 'current');
    const isNativeBook = name => nativeBookName() ? bookKey(name) === nativeBookName() : !own(library().books, bookKey(name));
    const normalizeEntries = entries => {
        const seen = new Set();
        return list(entries).map((entry, index) => {
            let uid = entry?.uid;
            if (uid === undefined || seen.has(String(uid))) { uid = index; while (seen.has(String(uid))) uid++; }
            seen.add(String(uid));
            return { ...copy(entry), uid, name: entry?.name || '', enabled: entry?.enabled !== false, content: entry?.content || '', probability: entry?.probability ?? 100,
                strategy: { type: 'selective', keys: [], keys_secondary: { logic: 'and_any', keys: [] }, scan_depth: 'same_as_global', ...copy(entry?.strategy) },
                position: { type: 'after_character_definition', role: 'system', depth: 0, order: 100, ...copy(entry?.position) },
                recursion: { prevent_incoming: false, prevent_outgoing: false, delay_until: null, ...copy(entry?.recursion) },
                effect: { sticky: null, cooldown: null, delay: null, ...copy(entry?.effect) } };
        });
    };
    const hasHostWorldbookBridge = () => Boolean(typeof request === "function" && (state().hostWorldbookBridge === true || state().sessionId));
    const isHostSyncedBook = key => hasHostWorldbookBridge() && Boolean(library().hostBooks[key] || state().chatWorldbook === key);
    const isLocalWorldbook = key => own(library().books, key) && !isHostSyncedBook(key) && key !== nativeBookName();
    const isHostBook = name => isNativeBook(name) || isHostSyncedBook(bookKey(name)) || (hasHostWorldbookBridge() && !isLocalWorldbook(bookKey(name)));
    const hostBookName = name => bookKey(name);
    expose("getWorldbookNames", () => [...new Set([...(nativeBooks.getWorldbookNames?.() || []), ...Object.keys(library().books), ...Object.keys(library().hostBooks), state().chatWorldbook].filter(Boolean))], "hybrid", true);
    expose("getWorldbook", async name => {
        if (isHostBook(name) && nativeBooks.getWorldbook) return nativeBooks.getWorldbook(hostBookName(name));
        return copy(library().books[bookKey(name)] || []);
    }, "hybrid", true);
    expose("replaceWorldbook", async (name, entries) => {
        if (isHostBook(name) && nativeBooks.replaceWorldbook) return nativeBooks.replaceWorldbook(hostBookName(name), entries);
        if (isHostBook(name) && nativeBooks.updateWorldbookWith) return nativeBooks.updateWorldbookWith(hostBookName(name), () => entries);
        library().books[bookKey(name)] = normalizeEntries(entries);
        save();
    }, "hybrid", true);
    expose("updateWorldbookWith", async (name, updater) => {
        if (isHostBook(name) && nativeBooks.updateWorldbookWith) return nativeBooks.updateWorldbookWith(hostBookName(name), updater);
        return await update(await w.getWorldbook(name), updater, async next => { await w.replaceWorldbook(name, next); return await w.getWorldbook(name); });
    }, "hybrid", true);
    expose("createWorldbook", async (name, entries = []) => {
        const key = bookKey(name);
        if (w.getWorldbookNames().includes(key)) return false;
        const normalized = normalizeEntries(entries);
        if (hasHostWorldbookBridge()) {
            const res = await request("createTavernHelperWorldbook", { name: key, entries: normalized });
            if (res?.stale) throw new Error("聊天已变化，世界书未创建");
            if (!res?.created && !res?.existed) throw new Error("世界书未创建");
            library().hostBooks[key] = true;
            save();
            return res.created;
        }
        library().books[key] = normalized;
        save();
        return true;
    }, "hybrid", true);
    expose('createOrReplaceWorldbook', async (name, entries = []) => {
        if (!w.getWorldbookNames().includes(bookKey(name))) return w.createWorldbook(name, entries);
        await w.replaceWorldbook(name, entries); return true;
    });
    expose('deleteWorldbook', async name => {
        const key = bookKey(name), books = library().books;
        if (!own(books, key)) return false;
        delete books[key];
        if (library().hostBooks) delete library().hostBooks[key];
        const bindings = library().bindings;
        for (const binding of Object.values(bindings)) {
            if (binding && typeof binding === 'object') {
                if (binding.primary === key) binding.primary = null;
                if (binding.additional) binding.additional = binding.additional.filter(value => value !== key);
            }
        }
        if (bindings.chat === key) bindings.chat = null;
        bindings.global = list(bindings.global).filter(value => value !== key); save(); return true;
    });
    // Native entry operations delegate through the wrapped versioned updater.
    expose('createWorldbookEntries', async (name, additions) => {
        if (isNativeBook(name) && nativeBooks.createWorldbookEntries) return nativeBooks.createWorldbookEntries(name, additions);
        let added = [];
        const worldbook = await w.updateWorldbookWith(name, current => {
            const max = current.reduce((n, e) => Math.max(n, Number(e.uid) || 0), -1);
            added = normalizeEntries(list(additions).map((e, i) => ({ ...e, uid: max + i + 1 })));
            return current.concat(added);
        });
        return { worldbook, new_entries: worldbook.filter(e => added.some(a => String(a.uid) === String(e.uid))) };
    }, 'hybrid', true);
    expose('deleteWorldbookEntries', async (name, predicate) => {
        if (isNativeBook(name) && nativeBooks.deleteWorldbookEntries) return nativeBooks.deleteWorldbookEntries(name, predicate);
        let deleted = [];
        const worldbook = await w.updateWorldbookWith(name, current => {
            deleted = current.filter(e => typeof predicate === 'function' && predicate(copy(e)));
            return current.filter(e => !deleted.includes(e));
        });
        return { worldbook, deleted_entries: deleted };
    }, 'hybrid', true);
    const nativeRebindCharWorldbooks = typeof w.rebindCharWorldbooks === 'function' ? w.rebindCharWorldbooks : null;
    const charBindingKey = name => 'character:' + String(!name || name === 'current' ? state().characterName || 'current' : name);
    expose('getCharWorldbookNames', name => copy(
        (!name || name === 'current' || name === state().characterName) && w.SillyTavern?.dshWorldInfo?.binding()
        || library().bindings[charBindingKey(name)] || nativeBooks.getCharWorldbookNames?.(name)
        || { primary: nativeBookName(), additional: [] }), 'hybrid', true);
    expose('rebindCharWorldbooks', async (name, binding) => {
        const next = { primary: null, additional: [], ...copy(binding) };
        const names = [next.primary, ...list(next.additional)].filter(v => typeof v === 'string' && v.trim());
        const isCurrent = !name || name === 'current' || name === state().characterName;
        const usesLocalOnly = names.some(bookName => Object.hasOwn(library().books, bookName) && !isHostSyncedBook(bookName));
        if (nativeRebindCharWorldbooks && isCurrent && !usesLocalOnly) {
            const persisted = await nativeRebindCharWorldbooks(name, next);
            library().bindings[charBindingKey(name)] = copy(persisted || next);
            save();
            return copy(persisted || next);
        }
        library().bindings[charBindingKey(name)] = next;
        save();
        return copy(next);
    }, 'hybrid', true);
    expose('getGlobalWorldbookNames', () => copy(library().bindings.global || []), 'local', true);
    expose('rebindGlobalWorldbooks', async names => { library().bindings.global = copy(list(names)); save(); });
    expose("getChatWorldbookName", () => {
        if (hasHostWorldbookBridge()) return state().chatWorldbook || null;
        return library().bindings.chat || null;
    }, "hybrid", true);
    expose("rebindChatWorldbook", async (_chat, name) => {
        const nextName = name == null ? null : String(name);
        if (hasHostWorldbookBridge()) {
            const result = await request("rebindTavernHelperWorldbooks", { binding: { mode: "chat", chatWorldbook: nextName } });
            if (!result?.updated || result.stale) throw new Error("聊天已变化，世界书未重绑");
            state().chatWorldbook = result.chatWorldbook;
            return;
        }
        library().bindings.chat = nextName;
        save();
    }, "hybrid", true);
    expose("getOrCreateChatWorldbook", async (_chat, name) => {
        const current = w.getChatWorldbookName("current");
        if (current) return current;
        const selected = name || "Chat " + uuid();
        if (isLocalWorldbook(selected) && hasHostWorldbookBridge()) {
            const res = await request("createTavernHelperWorldbook", { name: selected, entries: copy(library().books[selected]) });
            if (!res?.created) throw new Error("本地世界书未能保存到宿主");
            library().hostBooks[selected] = true;
            save();
        } else await w.createWorldbook(selected);
        await w.rebindChatWorldbook("current", selected);
        return w.getChatWorldbookName("current");
    });

    const FORMAL_WORLDBOOK_ENTRY_FIELDS = new Set(['uid', 'comment', 'content', 'enabled', 'type', 'keys', 'filters', 'logic', 'scan_depth',
        'position', 'depth', 'order', 'probability', 'exclude_recursion', 'prevent_recursion', 'sticky', 'cooldown', 'delay',
        'strategy', 'recursion', 'effect', 'extra']);
    // Legacy fields must win over stale look-alikes kept in `extra`. The
    // previous spread order let an unknown old key overwrite the mapped value.
    const legacy = e => ({ ...copy(e.extra || {}), uid: e.uid, comment: e.name, content: e.content, enabled: e.enabled,
        type: e.strategy?.type || 'selective', keys: copy(e.strategy?.keys || []), filters: copy(e.strategy?.keys_secondary?.keys || []),
        logic: e.strategy?.keys_secondary?.logic || 'and_any', scan_depth: e.strategy?.scan_depth ?? 'same_as_global',
        position: e.position?.type === 'at_depth' ? 'at_depth_as_' + (e.position.role || 'system') : e.position?.type || 'after_character_definition',
        depth: e.position?.depth ?? null, order: e.position?.order ?? 100, probability: e.probability ?? 100,
        exclude_recursion: e.recursion?.prevent_incoming || false, prevent_recursion: e.recursion?.prevent_outgoing || false,
        sticky: e.effect?.sticky ?? null, cooldown: e.effect?.cooldown ?? null, delay: e.effect?.delay ?? null });
    function modern(e, previous = {}) {
        const atDepth = /^at_depth_as_(system|assistant|user)$/.exec(e.position || '');
        const extra = {};
        for (const [key, value] of Object.entries({ ...copy(previous.extra || {}), ...copy(e.extra || {}) })) {
            if (!FORMAL_WORLDBOOK_ENTRY_FIELDS.has(key)) extra[key] = copy(value);
        }
        for (const [key, value] of Object.entries(copy(e || {}))) {
            if (!FORMAL_WORLDBOOK_ENTRY_FIELDS.has(key)) extra[key] = value;
        }
        return { ...previous, uid: e.uid ?? previous.uid, name: e.comment ?? previous.name ?? '', content: e.content ?? previous.content ?? '', enabled: e.enabled ?? previous.enabled ?? true,
            probability: e.probability ?? previous.probability ?? 100,
            strategy: { ...previous.strategy, type: e.type ?? previous.strategy?.type ?? 'selective', keys: e.keys ?? previous.strategy?.keys ?? [],
                keys_secondary: { logic: e.logic ?? previous.strategy?.keys_secondary?.logic ?? 'and_any', keys: e.filters ?? previous.strategy?.keys_secondary?.keys ?? [] }, scan_depth: e.scan_depth ?? previous.strategy?.scan_depth ?? 'same_as_global' },
            position: { ...previous.position, type: atDepth ? 'at_depth' : e.position ?? previous.position?.type ?? 'after_character_definition', role: atDepth?.[1] || previous.position?.role || 'system', depth: e.depth ?? previous.position?.depth ?? 0, order: e.order ?? previous.position?.order ?? 100 },
            recursion: { ...previous.recursion, prevent_incoming: e.exclude_recursion ?? previous.recursion?.prevent_incoming ?? false, prevent_outgoing: e.prevent_recursion ?? previous.recursion?.prevent_outgoing ?? false },
            effect: { sticky: e.sticky ?? previous.effect?.sticky ?? null, cooldown: e.cooldown ?? previous.effect?.cooldown ?? null, delay: e.delay ?? previous.effect?.delay ?? null }, extra };
    }
    function readLocalWorldInfo(name) {
        if (!isLocalWorldbook(name)) throw new Error("找不到本地世界书");
        const entries = {};
        for (const entry of library().books[name]) {
            const uid = Number(entry.uid);
            if (!Number.isSafeInteger(uid) || uid < 0 || own(entries, uid)) throw new Error("世界书条目编号无效或重复");
            const row = legacy(entry);
            entries[uid] = { ...row, uid, key: copy(row.keys) };
        }
        return { name, entries };
    }
    function saveLocalWorldInfo(name, document, baseline) {
        const current = readLocalWorldInfo(name);
        if (JSON.stringify(current) !== JSON.stringify(baseline)) throw new Error("世界书已被其他操作修改，请重新读取后重试");
        if (!document.entries || Array.isArray(document.entries) || typeof document.entries !== "object") throw new Error("世界书 entries 必须是对象");
        const patches = Object.entries(document.entries);
        if (patches.some(([key, entry]) => !Number.isSafeInteger(entry?.uid) || String(entry.uid) !== key || !own(current.entries, key))
            || patches.length !== Object.keys(current.entries).length) throw new Error("聊天世界书的新增或删除请使用 TavernHelper 世界书 API");
        library().books[name] = library().books[name].map(entry => {
            const patch = { ...document.entries[Number(entry.uid)], uid: entry.uid };
            if (JSON.stringify(patch.key) !== JSON.stringify(current.entries[Number(entry.uid)].key)) patch.keys = patch.key;
            delete patch.key;
            return modern(patch, entry);
        });
        save();
        return readLocalWorldInfo(name);
    }
    expose('getLorebooks', () => w.getWorldbookNames(), 'hybrid', true);
    expose('createLorebook', name => w.createWorldbook(name));
    expose('deleteLorebook', name => w.deleteWorldbook(name));
    expose('getCharLorebooks', (option = {}) => w.getCharWorldbookNames(option.name || 'current'), 'hybrid', true);
    expose('getCurrentCharPrimaryLorebook', () => w.getCharWorldbookNames('current').primary, 'hybrid', true);
    expose('setCurrentCharLorebooks', binding => w.rebindCharWorldbooks('current', { ...w.getCharWorldbookNames('current'), ...binding }));
    expose('getChatLorebook', () => w.getChatWorldbookName('current'));
    expose('setChatLorebook', name => w.rebindChatWorldbook('current', name));
    expose('getOrCreateChatLorebook', name => w.getOrCreateChatWorldbook('current', name));
    expose('getLorebookSettings', () => ({ scan_depth: 2, context_percentage: 25, budget_cap: 0, min_activations: 0, max_depth: 0, max_recursion_steps: 0,
        insertion_strategy: 'evenly', include_names: false, recursive: false, case_sensitive: false, match_whole_words: false, use_group_scoring: false, overflow_alert: false,
        ...copy(library().lorebookSettings), selected_global_lorebooks: w.getGlobalWorldbookNames() }), 'local', true);
    expose('setLorebookSettings', settings => {
        library().lorebookSettings = { ...w.getLorebookSettings(), ...copy(settings) };
        if (settings?.selected_global_lorebooks) library().bindings.global = copy(settings.selected_global_lorebooks); save();
    }, 'local', true);
    expose('getLorebookEntries', async name => isNativeBook(name) && nativeLegacy.getLorebookEntries ? nativeLegacy.getLorebookEntries(name) : (await w.getWorldbook(name)).map(legacy), 'hybrid', true);
    expose('replaceLorebookEntries', (name, entries) => w.replaceWorldbook(name, list(entries).map(e => modern(e))));
    expose('updateLorebookEntriesWith', async (name, updater) => {
        await w.updateWorldbookWith(name, current => update(current.map(legacy), updater, next => list(next).map(e => modern(e, current.find(old => old.uid === e.uid)))));
        return w.getLorebookEntries(name);
    });
    expose('updatelorebookEntriesWith', (...args) => w.updateLorebookEntriesWith(...args));
    expose('setLorebookEntries', async (name, patches) => {
        if (isNativeBook(name) && nativeLegacy.setLorebookEntries) return nativeLegacy.setLorebookEntries(name, patches);
        await w.updateWorldbookWith(name, current => current.map(e => {
            const patch = list(patches).find(p => p.uid === e.uid); return patch ? modern(patch, e) : e;
        })); return w.getLorebookEntries(name);
    }, 'hybrid', true);
    expose('createLorebookEntries', async (name, entries) => {
        if (isNativeBook(name) && nativeLegacy.createLorebookEntries) return nativeLegacy.createLorebookEntries(name, entries);
        const result = await w.createWorldbookEntries(name, list(entries).map(e => modern(e)));
        return { entries: result.worldbook.map(legacy), new_uids: result.new_entries.map(e => e.uid) };
    }, 'hybrid', true);
    expose('deleteLorebookEntries', async (name, uids) => {
        if (isNativeBook(name) && nativeLegacy.deleteLorebookEntries) return nativeLegacy.deleteLorebookEntries(name, uids);
        const result = await w.deleteWorldbookEntries(name, e => list(uids).includes(e.uid));
        return { entries: result.worldbook.map(legacy), delete_occurred: result.deleted_entries.length > 0 };
    }, 'hybrid', true);

    const defaults = {
        settings: { max_context: 32768, max_completion_tokens: 4096, reply_count: 1, should_stream: false, temperature: 1, frequency_penalty: 0, presence_penalty: 0, top_p: 1, repetition_penalty: 1, min_p: 0, top_k: 0, top_a: 0, seed: -1, squash_system_messages: false, reasoning_effort: 'auto', request_thoughts: false, request_images: false, enable_function_calling: false, enable_web_search: false, allow_sending_images: 'disabled', allow_sending_videos: false, character_name_prefix: 'none', wrap_user_messages_in_quotes: false },
        prompts: [], prompts_unused: [], extensions: {}
    };
    const presetKey = name => !name || name === 'in_use' ? library().loadedPreset || state().presetName || 'DSH' : String(name);
    const preset = value => ({ ...copy(defaults), ...copy(value), settings: { ...defaults.settings, ...copy(value?.settings) }, extensions: { ...copy(value?.extensions) } });
    constant('default_preset', copy(defaults));
    constant('builtin_prompt_default_order', ['world_info_before', 'persona_description', 'char_description', 'char_personality', 'scenario', 'world_info_after', 'dialogue_examples', 'chat_history', 'user_input']);
    expose('getPresetNames', () => [...new Set([presetKey('in_use'), ...Object.keys(library().presets)])]);
    expose('getLoadedPresetName', () => presetKey('in_use'));
    expose('getPreset', name => preset(library().presets[presetKey(name)] || state().preset));
    expose('loadPreset', name => { if (!w.getPresetNames().includes(name)) return false; library().loadedPreset = name; save(); return true; });
    expose('createPreset', async (name, value) => { if (w.getPresetNames().includes(name)) return false; library().presets[name] = preset(value); save(); return true; });
    expose('createOrReplacePreset', async (name, value) => { library().presets[presetKey(name)] = preset(value); save(); return true; });
    expose('replacePreset', async (name, value) => { await w.createOrReplacePreset(name, value); });
    expose('setPreset', async (name, value) => { const previous = w.getPreset(name); await w.replacePreset(name, { ...previous, ...value, settings: { ...previous.settings, ...value?.settings } }); return w.getPreset(name); });
    expose('updatePresetWith', (name, updater) => update(w.getPreset(name), updater, async next => { await w.replacePreset(name, next); return w.getPreset(name); }));
    expose('deletePreset', async name => { const exists = own(library().presets, name); delete library().presets[name]; if (library().loadedPreset === name) delete library().loadedPreset; save(); return exists; });
    expose('renamePreset', async (name, next) => { if (!own(library().presets, name) || w.getPresetNames().includes(next)) return false; library().presets[next] = library().presets[name]; delete library().presets[name]; if (library().loadedPreset === name) library().loadedPreset = next; save(); return true; });
    const systemPromptIds = ['main', 'nsfw', 'jailbreak', 'enhanceDefinitions'];
    const placeholders = ['worldInfoBefore', 'personaDescription', 'charDescription', 'charPersonality', 'scenario', 'worldInfoAfter', 'dialogueExamples', 'chatHistory'];
    expose('isPresetNormalPrompt', p => !!p && !systemPromptIds.includes(p.id) && !placeholders.includes(p.id));
    expose('isPresetSystemPrompt', p => systemPromptIds.includes(p?.id));
    expose('isPresetPlaceholderPrompt', p => placeholders.includes(p?.id));

    const nativeCharData = w.getCharData;
    const nativeCharacter = () => {
        const raw = nativeCharData?.('current') || state().character || {};
        return raw.data || raw;
    };
    const currentCharacterName = () => state().characterName || nativeCharacter().name || null;
    const legacyCharacterId = () => {
        const name = currentCharacterName();
        return name ? name + '.png' : null;
    };
    // The ST view already resolves avatar and card path, including deferred card reads.
    const currentCharacterId = () => w.SillyTavern?.characters?.[0]?.avatar
        || state().character?.avatar || state().character?.path || legacyCharacterId();
    const isCurrentCharacter = key => key === currentCharacterName() || key === legacyCharacterId() || key === currentCharacterId();
    const characterKey = name => !name || name === 'current' ? currentCharacterName() || 'current' : String(name);
    function characterRecord(name, format) {
        const key = characterKey(name), store = library().characters;
        const stored = store[key] || Object.values(store).find(c => c.avatar === key || c.name === key);
        const current = !stored && isCurrentCharacter(key);
        const raw = stored || (current ? nativeCharacter() : {});
        const avatar = raw.avatar || (current && legacyCharacterId()) || key.replace(/\.png$/, '') + '.png';
        const record = { avatar, version: raw.version || raw.character_version || '', creator: raw.creator || '', creator_notes: raw.creator_notes || '', worldbook: raw.worldbook ?? raw.character_book?.name ?? nativeBookName(), description: raw.description || '', first_messages: raw.first_messages || [raw.first_mes || '', ...list(raw.alternate_greetings)],
            extensions: { ...copy(raw.extensions), tavern_helper: { scripts: [], variables: {}, ...copy(raw.extensions?.tavern_helper) } }, ...copy(raw) };
        const result = format === 'charData' ? { ...record, name: raw.name || key.replace(/\.png$/, ''), data: record } : record;
        return format && current && resources ? resources.exposeCharacterScripts(result, state().characterScriptAccess) : result;
    }
    expose('getCharacterNames', () => [...new Set([currentCharacterName(), ...Object.keys(library().characters)].filter(Boolean))]);
    expose('getCharacterIds', () => w.getCharacterNames().map(name => characterRecord(name).avatar));
    expose('getCurrentCharacterId', currentCharacterId);
    expose('getCharacter', async name => characterRecord(name, 'character'));
    expose('createCharacter', async (name, value) => { if (w.getCharacterNames().includes(name) || w.getCharacterIds().includes(name)) return false; library().characters[name] = { ...characterRecord(name), ...copy(value) }; save(); return true; });
    expose('createOrReplaceCharacter', async (name, value) => { library().characters[characterKey(name)] = { ...characterRecord(name), ...copy(value) }; save(); return true; });
    expose('replaceCharacter', async (name, value) => { await w.createOrReplaceCharacter(name, value); });
    expose('updateCharacterWith', async (name, updater) => update(await w.getCharacter(name), updater, async next => { await w.replaceCharacter(name, next); return w.getCharacter(name); }));
    expose('deleteCharacter', async name => { const key = characterKey(name), exists = own(library().characters, key); delete library().characters[key]; save(); return exists; });
    expose('getCharData', name => {
        const key = characterKey(name);
        if (!isCurrentCharacter(key) && !w.getCharacterNames().includes(key) && !w.getCharacterIds().includes(key)) return null;
        return characterRecord(name, 'charData');
    }, 'hybrid', true);
    expose('getCharAvatarPath', name => w.getCharData(name)?.avatar || null);
    expose('getChatHistoryBrief', async () => state().chatId ? [{ file_name: state().chatId, chat_items: state().messages?.length || 0 }] : []);
    expose('getChatHistoryDetail', async () => ({ chat: copy(state().messages || []) }));
    class RawCharacter {
        constructor(data) { this.data = copy(data || {}); }
        static find({ name = 'current' } = {}) { return w.getCharData(name); }
        static findIndex(name) { return w.getCharacterNames().indexOf(name); }
        static async getChatsFromFiles() { return w.getChatHistoryDetail(); }
        getCardData() { return copy(this.data); }
        getAvatarId() { return this.data.avatar || ''; }
        getRegexScripts() { return copy(this.data.data?.extensions?.regex_scripts || this.data.extensions?.regex_scripts || []); }
        getCharacterBook() { return copy(this.data.data?.character_book || this.data.character_book || null); }
        getWorldName() { return this.getCharacterBook()?.name || ''; }
    }
    constant('RawCharacter', RawCharacter);

    const currentUserName = () => {
        const current = state();
        const custom = typeof current.chatVariables?.playerName === 'string' ? current.chatVariables.playerName.trim() : '';
        return String(custom || current.playerName || w.SillyTavern?.getContext?.()?.name1 || (globalThis.__dshTavernT?.("common.5630b886") ?? "你"));
    };
    const personaKey = name => !name || name === 'current' ? currentUserName() : String(name);
    const personaRecord = name => ({ avatar_id: personaKey(name) + '.png', avatar: personaKey(name) + '.png', name: personaKey(name), title: '', description: '', position: 0, depth: 2, role: 0, lorebook: '', connections: [], is_default: false, ...copy(library().personas[personaKey(name)]) });
    expose('getUserName', currentUserName);
    expose('getPersonaNames', () => [...new Set([personaKey('current'), ...Object.keys(library().personas)])]);
    expose('getPersonaIds', () => w.getPersonaNames().map(name => personaRecord(name).avatar_id));
    expose('getCurrentPersonaName', () => personaKey('current'));
    expose('getCurrentPersonaId', () => personaRecord('current').avatar_id);
    expose('getPersona', name => copy(Object.values(library().personas).find(p => p.avatar_id === name) || personaRecord(name)));
    expose('getPersonaAvatarPath', name => w.getPersona(name).avatar || null);
    expose('createPersona', async (name, value) => { if (w.getPersonaNames().includes(name)) return false; library().personas[name] = { ...personaRecord(name), ...copy(value) }; save(); return true; });
    expose('createOrReplacePersona', async (name, value) => { library().personas[personaKey(name)] = { ...personaRecord(name), ...copy(value) }; save(); return true; });
    expose('replacePersona', async (name, value) => { await w.createOrReplacePersona(w.getPersona(name).name, value); });
    expose('updatePersonaWith', (name, updater) => update(w.getPersona(name), updater, async next => { await w.replacePersona(name, next); return w.getPersona(next.name); }));
    expose('deletePersona', async name => { const key = w.getPersona(name).name, exists = own(library().personas, key); delete library().personas[key]; save(); return exists; });

    // Extend variable scopes without sending unknown scopes into the host writer.
    const variableMethods = ['getVariables', 'replaceVariables', 'updateVariablesWith', 'insertOrAssignVariables', 'insertVariables', 'deleteVariable'];
    const nativeVariables = Object.fromEntries(variableMethods.map(name => [name, w[name]]));
    const localScope = option => ['preset', 'extension'].includes(option?.type);
    const scopeKey = option => option.type + ':' + (option.type === 'preset' ? presetKey('in_use') : option.extension_id || 'default');
    const schemas = new Map();
    for (const name of variableMethods) expose(name, function (...args) {
        const option = name === 'getVariables' ? args[0] : args[1];
        if (!localScope(option)) return nativeVariables[name]?.apply(w, args);
        const key = scopeKey(option), current = copy(library().variables[key] || {});
        const write = next => { library().variables[key] = copy(object(next)); save(); return copy(library().variables[key]); };
        if (name === 'getVariables') return current;
        if (name === 'replaceVariables') return write(args[0]);
        if (name === 'updateVariablesWith') return update(current, args[0], write);
        if (name === 'insertOrAssignVariables') return write(w._?.merge ? w._.merge(current, copy(args[0])) : { ...current, ...copy(args[0]) });
        if (name === 'insertVariables') return write({ ...copy(args[0]), ...current });
        const path = String(args[0]).split('.'); let target = current;
        for (const part of path.slice(0, -1)) { if (!target?.[part] || typeof target[part] !== 'object') return { variables: current, delete_occurred: true }; target = target[part]; }
        const deleted = delete target[path.at(-1)]; return { variables: write(current), delete_occurred: deleted };
    }, 'hybrid', true);
    expose('registerVariableSchema', (schema, option) => { schemas.set(JSON.stringify(option || {}), schema); });

    const nativeRegexes = { get: w.getTavernRegexes, replace: w.replaceTavernRegexes, update: w.updateTavernRegexesWith };
    const regexKey = option => (option?.type || option?.scope || 'global') + ':' + (option?.name || 'current');
    expose('getTavernRegexes', option => {
        const local = library().regexes[regexKey(option)];
        return copy(local || nativeRegexes.get?.(option) || []);
    }, 'hybrid', true);
    expose('replaceTavernRegexes', async (regexes, option = {}) => {
        if (nativeRegexes.replace && (!option.type || option.type === 'global') && (!option.scope || ['all', 'global'].includes(option.scope))) {
            await nativeRegexes.replace(regexes, option);
            delete library().regexes[regexKey(option)]; save(); return;
        }
        const type = option.type || option.scope || 'global';
        library().regexes[regexKey(option)] = copy(list(regexes));
        const groups = state().regexScripts || (state().regexScripts = {});
        groups[type] = list(regexes).map(r => ({ ...copy(r), name: r.script_name || '', findRegex: r.find_regex || '', replaceString: r.replace_string || '',
            trimStrings: r.trim_strings || [], placement: [r.source?.user_input && 1, r.source?.ai_output && 2, r.source?.slash_command && 3, r.source?.world_info && 5, r.source?.reasoning && 6].filter(Boolean),
            markdownOnly: r.destination?.display === true, promptOnly: r.destination?.prompt === true, runOnEdit: r.run_on_edit === true || r.runOnEdit === true,
            substituteRegex: (r.substitute_regex ?? r.substituteRegex) ?? 0, minDepth: r.min_depth, maxDepth: r.max_depth }));
        save();
    }, 'hybrid', true);
    expose('updateTavernRegexesWith', (updater, option) => update(w.getTavernRegexes(option), updater, async next => { await w.replaceTavernRegexes(next, option); return w.getTavernRegexes(option); }), 'hybrid', true);
    expose('importRawTavernRegex', (filename, content) => {
        try {
            const raw = JSON.parse(String(content)); if (!raw?.findRegex) return false;
            const current = w.getTavernRegexes({ type: 'global' });
            const placements = list(raw.placement).map(Number);
            current.push({ id: uuid(), script_name: String(filename), enabled: raw.disabled !== true, find_regex: raw.findRegex, replace_string: raw.replaceString || '', trim_strings: raw.trimStrings || [],
                source: { user_input: placements.includes(1), ai_output: placements.includes(2), slash_command: placements.includes(3), world_info: placements.includes(5), reasoning: placements.includes(6) },
                destination: { display: !!raw.markdownOnly, prompt: !!raw.promptOnly }, run_on_edit: !!raw.runOnEdit, substitute_regex: (raw.substituteRegex ?? raw.substitute_regex) ?? 0, min_depth: raw.minDepth ?? null, max_depth: raw.maxDepth ?? null });
            // This legacy API is synchronous; changes are visible immediately and
            // the missing native writer falls back to the local registry.
            void w.replaceTavernRegexes(current, { type: 'global' }); return true;
        } catch (_) { return false; }
    });

    // Audio uses real browser media elements; rejected autoplay is a normal state.
    const players = new Map();
    const audioState = type => library().audio[type] || (library().audio[type] = { list: [], settings: { enabled: true, mode: 'repeat_one', muted: false, volume: 100 }, current: { src: '', title: '', playing: false, progress: 0 } });
    const normalizeAudio = audio => ({ title: String(audio?.title || audio?.url || ''), url: String(audio?.url || '') });
    expose('getAudioList', type => copy(audioState(type).list));
    expose('replaceAudioList', (type, values) => { audioState(type).list = list(values).map(normalizeAudio); save(); });
    expose('appendAudioList', (type, values) => { w.replaceAudioList(type, w.getAudioList(type).concat(list(values))); });
    expose('getAudioSettings', type => copy(audioState(type).settings));
    expose('setAudioSettings', (type, settings) => {
        Object.assign(audioState(type).settings, copy(settings));
        const player = players.get(type); if (player) { player.muted = !!audioState(type).settings.muted; player.volume = Math.max(0, Math.min(1, Number(audioState(type).settings.volume) / 100)); player.loop = audioState(type).settings.mode === 'repeat_one'; if (!audioState(type).settings.enabled) w.pauseAudio(type); } save();
    });
    expose('playAudio', (type, audio) => {
        const item = normalizeAudio(audio), s = audioState(type); s.current = { src: item.url, title: item.title, playing: false, progress: 0 };
        if (!s.settings.enabled || typeof w.Audio !== 'function') return;
        let player = players.get(type); if (!player) { player = new w.Audio(); players.set(type, player); }
        player.pause(); player.src = item.url; w.setAudioSettings(type, s.settings);
        const result = player.play(); if (result?.then) result.then(() => { s.current.playing = true; }, () => { s.current.playing = false; });
    });
    expose('pauseAudio', type => { players.get(type)?.pause(); audioState(type).current.playing = false; });
    expose('getCurrentAudio', type => {
        const player = players.get(type), current = audioState(type).current;
        return { ...copy(current), ...(player ? { playing: !player.paused, progress: Number.isFinite(player.duration) && player.duration > 0 ? player.currentTime / player.duration * 100 : 0 } : {}) };
    });
    w.addEventListener?.('pagehide', () => { for (const player of players.values()) player.pause(); }, { once: true });

    const scriptType = option => option?.type || 'character';
    expose('getScriptTrees', option => {
        const type = scriptType(option), override = library().scripts[type];
        if (override || type !== 'character') return copy(override || []);
        const access = state().characterScriptAccess;
        return copy(resources ? resources.characterScripts(access ? null : nativeCharacter(), access)
            : nativeCharacter().extensions?.tavern_helper?.scripts || []);
    });
    expose('replaceScriptTrees', (trees, option) => { library().scripts[scriptType(option)] = copy(list(trees)); save(); });
    expose('updateScriptTreesWith', (updater, option) => update(w.getScriptTrees(option), updater, next => { w.replaceScriptTrees(next, option); return w.getScriptTrees(option); }));
    expose('getScriptId', () => String(state().scriptId || 'message-' + (w.getCurrentMessageId?.() ?? 0)));
    expose('getScriptName', () => w.getScriptId());
    expose('getScriptInfo', () => library().scriptInfo || '');
    expose('replaceScriptInfo', value => { library().scriptInfo = String(value || ''); save(); });
    expose('getScriptButtons', () => copy(library().scriptButtons || []));
    expose('replaceScriptButtons', buttons => { library().scriptButtons = copy(list(buttons)); save(); });
    expose('updateScriptButtonsWith', updater => update(w.getScriptButtons(), updater, next => { w.replaceScriptButtons(next); return w.getScriptButtons(); }));
    expose('appendInexistentScriptButtons', buttons => { const current = w.getScriptButtons(); w.replaceScriptButtons(current.concat(list(buttons).filter(b => !current.some(c => c.name === b.name)))); });
    expose('getButtonEvent', name => 'dsh-compat-button:' + w.getScriptId() + ':' + name);
    expose('getAllEnabledScriptButtons', () => ({ [w.getScriptId()]: w.getScriptButtons().filter(b => b.visible).map(b => ({ button_name: b.name, button_id: w.getButtonEvent(b.name) })) }));
    expose('eventOnButton', (name, handler) => w.eventOn?.(w.getButtonEvent(name), handler));
    expose('reloadIframe', () => { w.location?.reload?.(); });
    // Destructive native history rewrites have no equivalent transaction yet.
    for (const name of ['deleteChatMessages', 'rotateChatMessages']) expose(name, async () => { warn(name); });
    if (typeof w.injectPrompts !== 'function') installPromptApi({ window: w, request, copy });
    expose('injectPrompts', w.injectPrompts);
    expose('uninjectPrompts', w.uninjectPrompts);
    const macros = new Map();
    expose('registerMacroLike', (regex, replacer) => { macros.set(String(regex), { regex, replacer }); return { unregister: () => macros.delete(String(regex)) }; });
    expose('unregisterMacroLike', regex => { macros.delete(String(regex)); });
    const substitute = w.substitudeMacros;
    if (substitute) {
        const enhancedSubstitute = (...args) => {
            let text = substitute.apply(w, args);
            for (const entry of macros.values()) text = text.replace(entry.regex, (...match) => entry.replacer(args[1] || {}, ...match));
            if (typeof w.__dshTavernExpandCustomMacros === 'function') text = w.__dshTavernExpandCustomMacros(text);
            return text;
        };
        expose('substitudeMacros', enhancedSubstitute, 'hybrid', true);
        expose('substituteMacros', enhancedSubstitute, 'hybrid', true);
    }

    // @include st-compat/slash-commands.js
    if (typeof installStSlashCommands === "function") installStSlashCommands({ window: w, fallbackTriggerSlash: w.triggerSlash, request });

    expose('getProxyPresetNames', () => []);
    expose('getModelList', async config => {
        if (typeof w.fetch !== 'function' || !config?.apiurl) return [];
        try {
            const url = new URL(String(config.apiurl), w.location?.href); url.pathname = url.pathname.replace(/\/(chat\/completions|models)\/?$/, '').replace(/\/$/, '') + '/models';
            const result = await w.fetch(url.href, { headers: config.key ? { Authorization: 'Bearer ' + config.key } : {} });
            if (!result.ok) return []; const data = await result.json(); return list(data.data || data.models).map(m => String(m.id || m.name || m));
        } catch (_) { return []; }
    });
    expose('isAdmin', () => false);
    expose('getTavernHelperExtensionId', () => 'dsh-tavern-helper');
    expose('getExtensionType', id => id === w.getTavernHelperExtensionId() ? 'system' : null);
    expose('isInstalledExtension', id => w.getExtensionType(id) !== null);
    expose('getExtensionInstallationInfo', async () => null);
    expose('getExtensionStatus', id => w.getExtensionInstallationInfo(id));
    for (const name of ['installExtension', 'uninstallExtension', 'reinstallExtension', 'updateExtension']) expose(name, async () => { warn(name); return response({ success: false, error: 'DSH extensions are managed by the host' }, 501); });
    expose('getTavernVersion', () => String(state().hostVersion || '0.0.0'));
    expose('getTavernHelperVersion', () => '4.8.19');
    expose('uploadTavernFile', async (name, base64) => { const url = String(base64).startsWith('data:') ? String(base64) : 'data:application/octet-stream;base64,' + String(base64); library().files[name] = url; save(); return url; });
    expose('getTavernFile', async name => {
        const url = library().files[name];
        if (!url) return response({ error: 'File not found' }, 404);
        if (typeof w.fetch === 'function') { try { return await w.fetch(url); } catch (_) {} }
        return response({ url });
    });
    expose('deleteTavernFile', async name => { const exists = own(library().files, name); delete library().files[name]; save(); return exists; });
    async function parseImport(content) { try { return JSON.parse(typeof content?.text === 'function' ? await content.text() : String(content)); } catch (_) { return null; } }
    expose('importRawPreset', async (name, content) => { const data = await parseImport(content); return data ? w.createOrReplacePreset(name, data) : false; });
    expose('importRawWorldbook', async (name, content) => {
        const data = await parseImport(content); if (!data) return response({ success: false }, 400);
        const entries = Array.isArray(data) ? data : Object.values(data.entries || {});
        await w.createOrReplaceWorldbook(name, entries.map(e => e.strategy ? e : modern({ ...e, comment: e.comment || e.name, type: e.constant ? 'constant' : 'selective' })));
        return response({ success: true });
    });
    expose('importRawCharacter', async (name, content) => { const data = await parseImport(content); if (!data) return response({ success: false }, 400); await w.createOrReplaceCharacter(name, data.data || data); return response({ success: true }); });
    expose('importRawChat', async () => { warn('importRawChat'); return response({ success: false, error: 'Native chat import requires the host importer' }, 501); });

    constant('builtin', {
        addOneMessage: () => { warn('builtin.addOneMessage'); }, copyText: text => { void copyTavernText(String(text), w); },
        duringGenerating: () => !!state().generating, getImageTokenCost: async () => 0, getVideoTokenCost: async () => 0,
        parseRegexFromString: value => { try { const m = /^\/([\s\S]*)\/([a-z]*)$/.exec(value); return m ? new RegExp(m[1], m[2]) : new RegExp(value); } catch (_) { return null; } },
        promptManager: { messages: [], getPromptCollection: () => ({ collection: w.getPreset('in_use').prompts }) },
        reloadAndRenderChatWithoutEvents: async () => { await w.refreshOneMessage?.(w.getCurrentMessageId?.() ?? 0); }, reloadChatWithoutEvents: async () => {},
        reloadEditor() {}, reloadEditorDebounced() {}, renderMarkdown: text => w.marked?.parse?.(String(text)) || String(text), renderPromptManager() {}, renderPromptManagerDebounced() {},
        saveSettings: async () => { save(); }, uuidv4: uuid
    });
    // Preserve canonical ST_TAVERN_EVENTS without duplicating event strings.
    const baseEvents = tavernEvents && typeof tavernEvents === 'object'
        ? tavernEvents
        : (typeof ST_TAVERN_EVENTS === 'object' && ST_TAVERN_EVENTS ? ST_TAVERN_EVENTS : null);
    w.tavern_events = Object.assign({}, baseEvents || {}, w.tavern_events || {});
    constant('tavern_events', w.tavern_events);
    constant('_th_impl', {
        _log(name, level, ...args) {
            const method = ['error', 'warn', 'info', 'debug', 'log'].includes(String(level || '').toLowerCase())
                ? String(level).toLowerCase()
                : 'log';
            const fn = w.console && typeof w.console[method] === 'function' ? w.console[method] : w.console?.log;
            if (typeof fn === 'function') fn.call(w.console, '[' + String(name || 'TavernHelper') + ']', ...args);
        },
        writeExtensionField: async (characterId, key, value) => {
            const ctx = w.SillyTavern?.getContext?.() || w.SillyTavern;
            if (ctx && typeof ctx.writeExtensionField === 'function') {
                return await ctx.writeExtensionField(characterId, key, value);
            }
            return false;
        },
    });
    const boundFrameCleanups = new WeakMap();
    function trackBoundListener(frameWin, stop) {
        if (!frameWin || frameWin === w || typeof stop !== 'function' || typeof frameWin.addEventListener !== 'function') return;
        let cleanups = boundFrameCleanups.get(frameWin);
        if (!cleanups) {
            cleanups = new Set();
            boundFrameCleanups.set(frameWin, cleanups);
            const flush = () => {
                for (const fn of Array.from(cleanups)) {
                    try { fn(); } catch (_) {}
                }
                cleanups.clear();
            };
            frameWin.addEventListener('pagehide', flush, { once: true });
            frameWin.addEventListener('unload', flush, { once: true });
        }
        cleanups.add(stop);
    }
    function wrapBoundEventRegister(methodName) {
        return function (...args) {
            const fn = w[methodName];
            if (typeof fn !== 'function') return undefined;
            const handle = fn.apply(w, args);
            if (handle && typeof handle.stop === 'function') trackBoundListener(this, handle.stop);
            else if (typeof w.eventRemoveListener === 'function' && args.length >= 2) {
                trackBoundListener(this, () => w.eventRemoveListener(args[0], args[1]));
            }
            return handle;
        };
    }
    const boundHelperApi = {
        _getIframeName() {
            const name = this && (this.name || this.__TH_IFRAME_ID);
            if (name) return String(name);
            return typeof w.getIframeName === 'function' ? w.getIframeName() : '';
        },
        _getMessageId(iframeName) {
            const raw = iframeName !== undefined
                ? String(iframeName || '')
                : String((this && (this.name || this.__TH_IFRAME_ID)) || '');
            const match = /^TH-message--(-?\d+)--/.exec(raw);
            if (match) return Number(match[1]);
            if (typeof w.getMessageId === 'function') return w.getMessageId(iframeName);
            return typeof w.getCurrentMessageId === 'function' ? w.getCurrentMessageId() : 0;
        },
        _getCurrentMessageId() {
            return boundHelperApi._getMessageId.call(this);
        },
        _getScriptId() {
            const raw = String((this && (this.name || this.__TH_IFRAME_ID)) || '');
            if (raw) return raw;
            return typeof w.getScriptId === 'function' ? w.getScriptId() : '';
        },
        _getScriptName() {
            return boundHelperApi._getScriptId.call(this);
        },
        _reloadIframe() {
            if (this && this.location && typeof this.location.reload === 'function') this.location.reload();
            else if (typeof w.reloadIframe === 'function') w.reloadIframe();
        },
        _eventOn: wrapBoundEventRegister('eventOn'),
        _eventOnce: wrapBoundEventRegister('eventOnce'),
        _eventMakeLast: wrapBoundEventRegister('eventMakeLast'),
        _eventMakeFirst: wrapBoundEventRegister('eventMakeFirst'),
        _eventRemoveListener(...args) { return typeof w.eventRemoveListener === 'function' ? w.eventRemoveListener(...args) : undefined; },
        _eventClearEvent(...args) { return typeof w.eventClearEvent === 'function' ? w.eventClearEvent(...args) : undefined; },
        _eventClearListener(...args) { return typeof w.eventClearListener === 'function' ? w.eventClearListener(...args) : undefined; },
        _eventClearAll() { return typeof w.eventClearAll === 'function' ? w.eventClearAll() : undefined; },
    };
    constant('_bind', boundHelperApi);
    // Expose explicit status, never a catch-all Proxy claiming arbitrary APIs.
    const bookWrappers = Object.fromEntries(['getWorldbook', 'updateWorldbookWith', 'getCharWorldbookNames', 'getGlobalWorldbookNames', 'getChatWorldbookName'].map(name => [name, w[name]]));
    function refresh() {
        // Opening bridges replace their namespace and specialize reads to a draft.
        // Keep that draft transport underneath the same compatibility library.
        for (const [name, wrapper] of Object.entries(bookWrappers)) {
            if (w[name] !== wrapper) { nativeBooks[name] = w[name]; w[name] = wrapper; }
        }
        const namespace = w.TavernHelper || (w.TavernHelper = {});
        for (const name of exported) Object.defineProperty(namespace, name, { configurable: true, enumerable: true,
            get: () => w[name], set: value => { w[name] = value; } });
    }
    Object.defineProperty(w, '__dshTavernHelperCompatibility', { configurable: true, value: { modes, save, refresh, isLocalWorldbook, readLocalWorldInfo, saveLocalWorldInfo } });
}
