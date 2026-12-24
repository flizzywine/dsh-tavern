// dialogue bubbles.
// The model writes `@bubble:alias|name|mood|[line]` lines (thoughts as `[*...*]`);
// narration stays ordinary Markdown. Avatars, names and colors come from the
// card's bubble settings (host: lib/domain/dialogue-bubbles.js, RPC
// getDialogueBubbles / saveDialogueBubbles). Rendering needs no settings: an
// unknown alias gets a lettered placeholder.

// @include-protocol figure-resolution.cjs
// @include bubble-line.cjs

const BUBBLE_MOODS = __TAVERN_BUBBLE_MOODS__;
// Explicit engine declarations and alias-scoped figure declarations have the same status.
const CUSTOM_MOOD_MAX = 256;
const CUSTOM_MOOD_COLOR = "#8b8f99";
// Card emotion ids → chip colours: deterministic per id from the surface table's emotion palette (surfaces.cjs);
// harnesses without the surface table get the neutral colour.
function customMoodColors(ids) {
    return typeof forkSurfaces === "object" && forkSurfaces && typeof forkSurfaces.emotionColors === "function" ? forkSurfaces.emotionColors(ids) : (ids || []).map(() => CUSTOM_MOOD_COLOR);
}
const moodListCache = new WeakMap();
function moodWords(group) { return Array.isArray(group && group.words) ? group.words : String(group && group.words || "").split(" ").filter(Boolean); }
// Engine custom emotions [{ id, label, note }]. Figure rows use guidance instead.
function customEmotions(config) {
    const list = config && Array.isArray(config.emotions) ? config.emotions : [];
    return list.filter(item => item && typeof item.id === "string" && item.id && typeof item.label === "string" && item.label)
        .map(item => ({ id: item.id, label: item.label, ...(item.words ? {words:item.words} : {}), note: typeof item.note === "string" ? item.note : "" }));
}
// host and browser share the same per-figure vocabulary overlay.
function bubbleMoodList(config, alias) {
    if (alias !== undefined) return figureBubbleMoods(bubbleMoodList(config), bubbleCharacter(config,alias)?.emotions);
    if (!config || typeof config !== "object") return BUBBLE_MOODS.map(group => ({...group, builtin:true}));
    if (moodListCache.has(config)) return moodListCache.get(config);
    const builtinIds = new Set(BUBBLE_MOODS.map(group => group.id));
    const given = Array.isArray(config.moods) ? config.moods.filter(item => item && typeof item.id === "string" && item.id && item.label) : [];
    const custom = Array.isArray(config.emotions) ? customEmotions(config) : given.filter(item => !builtinIds.has(item.id) && item.builtin !== true).map(item => ({ id: item.id, label: String(item.label), note: item.note || "" }));
    const list = BUBBLE_MOODS.map(({note, ...group}) => ({ ...group, builtin: true })).concat(custom.filter(item => !builtinIds.has(item.id)).map(item => {
        const known = given.find(entry => entry.id === item.id);
        return { id: item.id, label: item.label, note: item.note, color: known && known.color || CUSTOM_MOOD_COLOR, words: item.words || known && known.words || "", builtin: false };
    }));
    moodListCache.set(config, list);
    return list;
}
// A mood word → its group: an exact id or label first (so a custom label wins over a builtin detailed word),
// then the builtin detailed words. `moods` defaults to the builtin emotions.
function bubbleMood(word, moods) {
    return matchBubbleMood(word, moods || BUBBLE_MOODS);
}
// One semantic badge across transcript and stage. Only the complete label grants an emotion colour.
function bubbleMoodBadge(word, moods, config, alias) {
    const row = bubbleMood(word, moods || BUBBLE_MOODS);
    if (!row?.label || row.id === bubbleCharacter(config, alias)?.defaultEmotion) return null;
    const known = bubbleMood(row.label, BUBBLE_MOODS), label = row.label.trim().toLowerCase();
    const exact = known && [known.id,known.label,...moodWords(known)].some(word => String(word).trim().toLowerCase() === label);
    return {label:row.label,color:exact ? known.color || null : null};
}
// A speaker's colour: its figure's own (形象色, else the colour sampled from its image), else the automatic colour the chat
// saved for it (stage-speaker-colors.js), keyed by its card character's alias, else by the speaker's own alias.
function bubbleColor(character, colors, alias) {
    const key = character ? character.alias : alias;
    return character?.color || (key && colors && Object.hasOwn(colors, key) ? colors[key] : undefined);
}

// Per-session bubble settings, shared by every rendered message.
const bubbleStore = (function () {
    const entries = new Map();
    const listeners = new Set(), watches = new Map();
    // While the stage service is away the host answers with 对话气泡 and 舞台模式 off, the same as a card that has them off.
    // So each entry carries the stage visit it was asked in (none while no stage stands on the session): off settings
    // from outside this visit are read once more (loadForStage), whichever the reason was. readIn: the visit the data itself
    // came in; a failed read keeps both.
    const visits = new Map();
    let lastVisit = 0;
    const visitOf = sessionId => visits.get(sessionId)?.id;
    const givesNoStage = data => Boolean(data?.config && !data.config.enabled && !data.config.stage?.enabled);
    function remember(sessionId, entry) {
        entries.delete(sessionId); entries.set(sessionId, entry);
        while (entries.size > 64) entries.delete(entries.keys().next().value);
    }
    function emit() { listeners.forEach(fn => fn()); }
    function load(sessionId, renew) {
        const current = entries.get(sessionId);
        // A renewal supersedes an in-flight read.
        if (current && !renew && (current.loading || current.data)) return;
        const request = { loading: true, data: current && current.data || null, readIn: current?.readIn, lostTo: current?.lostTo, visit: visitOf(sessionId) };
        remember(sessionId, request);
        rpc("getDialogueBubbles", { sessionId: sessionId }, sessionId).then(function (data) {
            if (entries.get(sessionId) !== request) return;
            remember(sessionId, { loading: false, data: data, readIn: request.visit, visit: request.visit });
            emit();
        }, function (error) {
            // REVISION_CONFLICT is no answer: something was written while the settings were read. It keeps them, as an offline read does.
            const revoked = ["FORBIDDEN", "CONSUMER_UNAVAILABLE", "ASSET_LIBRARY_UNAVAILABLE"].includes(error?.code);
            if (entries.get(sessionId) === request) {
                const data = revoked ? null : request.data;
                // Off settings from before the standing stage do not say this card is off: as good as none.
                const visit = visitOf(sessionId), outdated = visit !== undefined && request.readIn !== visit && givesNoStage(data);
                entries.set(sessionId, { loading: false, data, lostTo: revoked ? error.code : request.lostTo, readIn: request.readIn, failedIn: !data || outdated ? visit : undefined, visit: request.visit });
                emit();
            }
        });
    }
    return {
        subscribe(fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },
        get(sessionId) { const entry = entries.get(sessionId); if (entry) remember(sessionId, entry); return entry ? entry.data : null; },
        // The last read failed for the stage standing here and there are no settings to go on with (none, or outdated off
        // ones). A failure from before it came is not its own: it reads for itself first.
        failed(sessionId) { const visit = visitOf(sessionId); return visit !== undefined && entries.get(sessionId)?.failedIn === visit; },
        // The code of the read that took the settings away, until a read brings settings again.
        lostTo(sessionId) { return entries.get(sessionId)?.lostTo; },
        // A read ended without settings.
        unread(sessionId) { const entry = entries.get(sessionId); return Boolean(entry && !entry.loading && !entry.data); },
        load: load,
        // A stage consumer stands on this session until released; consumers standing together share one visit.
        visit(sessionId) {
            const visit = visits.get(sessionId) || { id: ++lastVisit, count: 0 };
            visits.set(sessionId, visit);
            visit.count++;
            return () => { if (--visit.count === 0) visits.delete(sessionId); };
        },
        loadForStage(sessionId) {
            const entry = entries.get(sessionId);
            load(sessionId, givesNoStage(entry?.data) && !entry.loading && entry.visit !== visitOf(sessionId));
        },
        watch(sessionId) {
            let watch = watches.get(sessionId);
            if (!watch) {
                const refresh = () => load(sessionId, true);
                const timer = setInterval(refresh, 60000);
                timer.unref?.();
                const resourceChanged = event => { if (tavernDataChangeAffects(event, ["cards", "worldbooks", "asset-packs", "chats"])) refresh(); };
                if (typeof document !== "undefined") document.addEventListener("visibilitychange", refresh);
                window.addEventListener("dsh-tavern-data-changed", resourceChanged);
                watch = {count:0, stop() {
                    clearInterval(timer);
                    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", refresh);
                    window.removeEventListener("dsh-tavern-data-changed", resourceChanged);
                }};
                watches.set(sessionId, watch);
            }
            watch.count++;
            return () => { if (--watch.count === 0) { watch.stop(); watches.delete(sessionId); } };
        },
        set(sessionId, data) {
            const update = previous => ({...previous, config:data.config, instruction:data.instruction, injection:data.injection});
            if (data.cardPath) for (const [id, entry] of entries) {
                if (entry.data?.cardPath === data.cardPath) entries.set(id, {loading:false, data:update(entry.data)});
            }
            const temporarySpeakerColors = entries.get(sessionId)?.data?.temporarySpeakerColors;
            remember(sessionId, {loading:false, data:{temporarySpeakerColors, ...data}, readIn:visitOf(sessionId), visit:visitOf(sessionId)}); emit();
        },
        invalidate(sessionId) { entries.delete(sessionId); emit(); }
    };
})();
// stage: the caller is the stage itself, wanted only while its service is up.
function useBubbles(sessionId, wanted, select, stage = false) {
    const data = React.useSyncExternalStore(bubbleStore.subscribe, function () {
        const value = bubbleStore.get(sessionId);
        return select ? select(value) : value;
    });
    React.useEffect(function () { if (wanted && stage) return bubbleStore.visit(sessionId); }, [wanted, sessionId, stage]);
    const asked = React.useRef(null);
    React.useEffect(function () {
        const again = wanted && asked.current === sessionId;
        asked.current = wanted ? sessionId : null;
        // Settings lost to a failed read come back with the next renewal, not at once.
        if (!wanted || again && bubbleStore.unread(sessionId)) return;
        (stage ? bubbleStore.loadForStage : bubbleStore.load)(sessionId);
    }, [wanted, sessionId, data, stage]);
    React.useEffect(function () { if (wanted) return bubbleStore.watch(sessionId); }, [wanted, sessionId]);
    return data;
}

// A chunk can change the words without changing its speaker. Batch only new identities,
// and keep the dimensions of their rows while the host supplies the first colour.
const speakerColorRequests = (() => {
    const sessions = new Map(), listeners = new Set();
    return {
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        get(sessionId, key) { return sessions.get(sessionId)?.colors.get(key); },
        request(sessionId, keys) {
            let state = sessions.get(sessionId);
            if (!state) {
                state = {colors:new Map(), queued:new Set(), running:false};
                sessions.set(sessionId, state);
                if (sessions.size > 64) sessions.delete(sessions.keys().next().value);
            }
            for (const key of keys) if (!state.colors.has(key)) {
                state.colors.set(key, undefined);
                state.queued.add(key);
            }
            if (state.running || !state.queued.size) return;
            state.running = true;
            queueMicrotask(async () => {
                while (state.queued.size) {
                    const batch = Array.from(state.queued).slice(0, 64);
                    for (const key of batch) state.queued.delete(key);
                    const speakers = batch.map(key => { const [alias, name] = JSON.parse(key); return {alias, name}; });
                    const result = await rpc('resolveSpeakerColors', {sessionId, speakers}, sessionId).catch(() => null);
                    batch.forEach((key, i) => state.colors.set(key, result?.colors?.[i] || false));
                    listeners.forEach(fn => fn());
                }
                state.running = false;
            });
        }
    };
})();
const speakerColorKey = line => line?.alias && line.name && JSON.stringify([line.alias, line.name]);
function useResolvedSpeakerColors(sessionId, config, saved, lines) {
    const keyOf = line => sessionId && speakerColorKey(line);
    const known = line => line?.alias && bubbleColor(bubbleCharacter(config,line), saved, line.alias);
    const keys = [...new Set(lines.filter(line => !known(line)).map(keyOf).filter(Boolean))];
    const request = JSON.stringify(keys);
    const snapshot = React.useSyncExternalStore(speakerColorRequests.subscribe, () =>
        JSON.stringify(keys.map(key => speakerColorRequests.get(sessionId, key))));
    React.useEffect(() => {
        if (request !== '[]') speakerColorRequests.request(sessionId, JSON.parse(request));
    }, [sessionId, request]);
    const results = JSON.parse(snapshot);
    const colors = new Map(keys.map((key, index) => [key, results[index]]));
    return {
        color: line => known(line) || colors.get(keyOf(line)) || undefined,
        pending: line => !!keyOf(line) && colors.get(keyOf(line)) === null
    };
}

// zoom uses an uncached original, never the stage overflow bitmap or thumbnail.
async function portraitSource(media, signal) {
    const descriptor = media.avatar;
    if (!descriptor) return {src:media.src, release() {}};
    const service = packTransport.service;
    const lease = await service.leaseMedia({packId:descriptor.ref.packId, hash:descriptor.hash});
    let original, target, source;
    try {
        if (lease.revision !== descriptor.revision && lease.contentHash !== descriptor.hash) throw new Error('ASSET_STALE');
        signal.throwIfAborted();
        const response = await fetch(lease.url, {credentials:'same-origin', signal});
        if (!response.ok) throw new Error('RESOURCE_READ_FAILED');
        original = URL.createObjectURL(await response.blob());
        signal.throwIfAborted();
        if (!media.crop) {
            const src = original; original = null;
            return {src, release() { URL.revokeObjectURL(src); }};
        }
        source = new Image();
        await new Promise((resolve, reject) => { source.onload = resolve; source.onerror = reject; source.src = original; });
        signal.throwIfAborted();
        const crop = media.crop, width = source.naturalWidth * crop.w, height = source.naturalHeight * crop.h;
        target = document.createElement('canvas');
        target.width = Math.max(1, Math.round(width)); target.height = Math.max(1, Math.round(height));
        target.getContext('2d').drawImage(source, source.naturalWidth * crop.x, source.naturalHeight * crop.y,
            width, height, 0, 0, target.width, target.height);
        const blob = await new Promise(resolve => target.toBlob(resolve, 'image/png'));
        signal.throwIfAborted();
        if (!blob) throw new Error('AVATAR_ENCODE_FAILED');
        const src = URL.createObjectURL(blob);
        return {src, release() { URL.revokeObjectURL(src); }};
    } finally {
        if (source) { source.onload = source.onerror = null; source.src = ''; }
        if (target) target.width = target.height = 0;
        if (original) URL.revokeObjectURL(original);
        void service.releaseLease(lease.ticket);
    }
}
// retain only decoded zooms, bounded across this browser session.
const portraitCache = new Map();
function portraitKey(media) {
    const avatar = media.avatar;
    return JSON.stringify([avatar?.sessionId, avatar?.ref, avatar?.hash, avatar?.revision, media.identity, media.crop]);
}
function portraitPreview(media, button) {
    const image = button?.querySelector('img');
    if (!image?.complete || !image.naturalWidth) return null;
    // Snapshot the displayed pixels so transcript cache eviction cannot revoke the preview.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const crop = image.parentElement?.dataset.avatarCrop;
    const rect = crop ? JSON.parse(crop) : {x:0,y:0,w:1,h:1};
    const width = image.naturalWidth * rect.w, height = image.naturalHeight * rect.h;
    const scale = 256 / Math.max(width, height);
    canvas.getContext('2d').drawImage(image, image.naturalWidth * rect.x, image.naturalHeight * rect.y,
        width, height, (256 - width * scale) / 2, (256 - height * scale) / 2, width * scale, height * scale);
    return canvas.toDataURL('image/png');
}
function showPortrait(media, caption, preview = media?.src) {
    if (!preview || typeof document === "undefined") return;
    const controller = new AbortController();
    const key = portraitKey(media);
    const cached = portraitCache.get(key);
    if (cached) { portraitCache.delete(key); portraitCache.set(key, cached); }
    // the one shared large view (image-viewer.js) — no frame, no caption;
    // the name and 差分 are its accessible name. The sharp crop replaces the preview once decoded.
    const viewer = openImageViewer({ src: cached?.src || preview, alt: caption || tavernT("assetPackFigureUi.4ceeeb31"), onClose: () => controller.abort() });
    if (cached || !media.avatar) return;
    return portraitSource(media, controller.signal).then(async value => {
        const sharp = new Image();
        try {
            await new Promise((resolve, reject) => { sharp.onload = resolve; sharp.onerror = reject; sharp.src = value.src; });
            if (controller.signal.aborted) { value.release(); return; }
            const previous = portraitCache.get(key);
            previous?.release();
            portraitCache.delete(key);
            portraitCache.set(key, value);
            while (portraitCache.size > 16) {
                const oldest = portraitCache.keys().next().value;
                portraitCache.get(oldest).release(); portraitCache.delete(oldest);
            }
            viewer.update({ src: value.src });
        } catch (_) { value.release(); }
        finally { sharp.onload = sharp.onerror = null; }
    }, () => { /* Keep the already displayed preview on lease/crop failure. */ });
}
// `outfitKey`: the outfit the round's stage state dresses this figure in (transcript-outfits.cjs). The opening outfit, or
// one the card no longer enables, reads the top level, as the stage projection degrades a retired costume.
function bubbleMediaDescriptor(character, mood, moods, outfitKey) {
    const group = bubbleMood(mood, moods);
    const media = outfitKey && character?.avatarMedia?.outfits?.[outfitKey] || character?.avatarMedia;
    return media?.moods?.[group?.id] || media?.default || null;
}
// Transcript avatars are body text and work with the stage off: without the stage client's resource owner a row holds
// the pack media lease itself until the avatar cache has its bitmap.
const bubbleLeaseOwner = {async acquire(descriptor) {
    const service = packTransport.service;
    const lease = await service.leaseMedia({packId:descriptor.ref.packId, hash:descriptor.hash});
    return {handle:{identity:descriptor.identity, url:lease.url}, release() { void service.releaseLease(lease.ticket); }};
}};
// Transcript and stage pin the same session/authority-owned bytes and Blob URL.
const bubbleMediaPool = (() => {
    let users = 0, generation = 0, warming = 0;
    const idle = [];
    // Per-row idle callbacks can all fire together after startup. Keep background
    // portrait work bounded without delaying a newly visible row's foreground load.
    function drain() {
        while (warming < 2 && idle.length) {
            const job = idle.shift();
            if (job.cancelled) continue;
            warming++;
            Promise.resolve().then(() => job.cancelled ? undefined : job.load())
                .catch(() => {}).finally(() => { warming--; drain(); });
        }
    }
    const changed = event => { if (event?.type === 'unavailable' || event?.revision === null) generation++; };
    return {
        get generation() { return generation; },
        warm(load) {
            const job = {load,cancelled:false};
            idle.push(job); drain();
            return () => { job.cancelled = true; const at = idle.indexOf(job); if (at !== -1) idle.splice(at,1); };
        },
        retain() {
            if (!users++) packListeners.add(changed);
            return {owner:stageSessions.resourceOwner || bubbleLeaseOwner, release() { if (!--users) packListeners.delete(changed); }};
        }
    };
})();
// observe against the transcript's own scroller. With the implicit viewport
// root, a scroller's overflow clip nullifies rootMargin, so there was no overscan at all.
// One scroller height above and below is prepared before it scrolls into view.
const bubbleViewport = (() => {
    const listeners = new Map(), observers = new Map(), nearest = new WeakMap();
    // Memoized per ancestor: a thousand-row transcript shares one ancestor chain.
    const scroller = node => {
        // the chat's own scroller is marked by the host. Reading computed overflow up each row's
        // chain forced style on every (content-visibility skipped) turn: ~470 ms opening 小圆. Other containers keep the walk.
        const marked = node?.closest?.('[data-conversation-scroll]');
        if (marked) return marked;
        const seen = [];
        let found = null;
        for (let parent = node?.parentElement; parent && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
            if (nearest.has(parent)) { found = nearest.get(parent); break; }
            seen.push(parent);
            if (/^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY)) { found = parent; break; }
        }
        for (const element of seen) nearest.set(element, found);
        return found;
    };
    return {watch(node, notify) {
        if (typeof IntersectionObserver === 'undefined') { notify(true); return () => {}; }
        const root = scroller(node);
        let observer = observers.get(root);
        if (!observer) observers.set(root, observer = {users:0, value:new IntersectionObserver(entries =>
            entries.forEach(entry => listeners.get(entry.target)?.(entry.isIntersecting)), {root, rootMargin:'100% 0px'})});
        observer.users++;
        listeners.set(node, notify); observer.value.observe(node);
        return () => {
            observer.value.unobserve(node); listeners.delete(node);
            if (!--observer.users) { observer.value.disconnect(); if (observers.get(root) === observer) observers.delete(root); }
        };
    }};
})();
function useBubbleMedia(sessionId, character, mood, moods, wanted = true, outfitKey) {
    const descriptor = bubbleMediaDescriptor(character, mood, moods, outfitKey);
    const session = stageSessions.get(sessionId);
    const authority = React.useSyncExternalStore(session?.subscribe || (() => () => {}), () => {
        const source = session?.getSnapshot().source;
        return source ? JSON.stringify([source.sessionId,source.authorityEpoch]) : null;
    });
    const activeStage = React.useSyncExternalStore(galActive.subscribe, galActive.get);
    const enabled = wanted && activeStage !== sessionId;
    const revision = usePackRevision();
    const generation = bubbleMediaPool.generation;
    const [loaded, setLoaded] = React.useState(null);
    const key = JSON.stringify([authority, descriptor?.identity, descriptor?.revision, generation]);
    const avatar = descriptor ? {...descriptor,sessionId} : null;
    const cache = typeof avatarCache === 'undefined' ? null : avatarCache;
    const cached = React.useSyncExternalStore(cache?.subscribe || (() => () => {}), () => avatar && cache?.ready(avatar) || null);
    React.useEffect(() => {
        if (activeStage === sessionId || cached || (!enabled && !cache)) { setLoaded(null); return; }
        if (!descriptor || stageSessions.resourceOwner && !authority) return;
        const pool = bubbleMediaPool.retain();
        let active = true, pin = null;
        // Idle rows warm their current mood without re-leasing cached faces.
        const load = () => {
            // The stage is being entered over this transcript: its faces would only compete with the entry page.
            if (typeof galEntering !== 'undefined' && galEntering.get() === sessionId) return Promise.resolve();
            if (enabled) setLoaded({key, loading:true});
            return pool.owner.acquire(descriptor, authority, {usage:enabled?'bubble-avatar':undefined}).then(async value => {
            if (!active) { value.release(); return; }
            pin = value;
            if (enabled) setLoaded({key, media:{identity:value.handle.identity, src:value.handle.url}});
            if (cache) await cache.prepare(avatar,value.handle.url);
            if (!enabled) { pin?.release(); pin = null; }
            }, () => { if (active) setLoaded(null); });
        };
        let cancel = () => {}, cancelWarm = () => {};
        const warm = () => { if (active) cancelWarm = bubbleMediaPool.warm(load); };
        if (enabled) void load();
        else if (typeof requestIdleCallback === 'function') {
            const task = requestIdleCallback(warm, {timeout:500});
            cancel = () => cancelIdleCallback(task);
        } else {
            const task = setTimeout(warm, 50);
            cancel = () => clearTimeout(task);
        }
        return () => { active = false; cancel(); cancelWarm(); pin?.release(); pin = null; pool.release(); };
    }, [key, descriptor?.revision, revision, enabled, cached, activeStage]);
    // under the stage a row keeps its already-cached face (no lease),
    // so entering/leaving does not replace every transcript avatar and restyle the chat.
    if (activeStage === sessionId) return cached ? {identity:descriptor.identity,src:cached,crop:descriptor.crop,avatar,originalSrc:undefined} : null;
    if (!enabled && !cached) return null;
    const media = enabled && loaded?.key === key ? loaded.media : null;
    return media || cached ? {...media,identity:descriptor.identity,src:media?.src || cached,crop:descriptor.crop,avatar,originalSrc:media?.src}
        : enabled && loaded?.key === key && loaded.loading ? {loading:true} : null;
}
function BubbleAvatar(props) {
    const h = React.createElement;
    const src = props.media?.src;
    const image = src ? h(PackImage, {identity:props.media.identity,src,crop:props.media.crop,avatar:props.media.avatar,originalSrc:props.media.originalSrc,alt:"",draggable:false}) : null;
    if (src && props.zoomable) return h("button", { type: "button", className: "fork-bubble-avatar fork-bubble-avatar-zoom", title: tavernT("common.c09b5207"),
        onClick: function (event) {
            const {moodLabel} = props;
            const anchor = event.nativeEvent?.tavernVisibleControl || event.currentTarget;
            showPortrait(props.media, (props.name || "") + (moodLabel ? " · " + moodLabel : ""), portraitPreview(props.media, anchor));
        } },
        image);
    if (src) return h("span", { className: "fork-bubble-avatar" }, image);
    // A faceless figure shows its name's first glyph. Loading: the shared spinner after 150 ms, restarted by a new
    // face (alias/mood); a failed lease stays empty.
    if (props.initial) return h("span", { className: "fork-bubble-avatar fork-bubble-avatar-ph", "aria-hidden": true, style: props.color ? figureInitialTile(props.color) : undefined }, props.initial);
    return h("span", { className: "fork-bubble-avatar" }, props.media?.loading ? h(Spinner, { key: JSON.stringify([props.alias,props.mood]), fill: true }) : null);
}

function BubbleRow(props) {
    const h = React.createElement;
    const segment = props.segment, config = props.config;
    const character = bubbleCharacter(config,segment);
    const name = bubbleDisplayName(segment, config);
    const imageColor = props.speakerColors ? props.speakerColors.color(segment) : bubbleColor(character, config?.temporarySpeakerColors, segment.alias);
    const color = imageColor || "var(--fork-figure-fallback)", figureName = Boolean(imageColor);
    const chars = Array.from(name);
    const moods = bubbleMoodList(config, character?.alias);
    const badge = bubbleMoodBadge(segment.mood, moods, config, character?.alias);
    const row = React.useRef(null), [visible, setVisible] = React.useState(false);
    React.useEffect(() => bubbleViewport.watch(row.current, setVisible), []);
    // Only adjust name lightness if contrast falls short.
    useFigureTextContrast(React, row, visible && figureName, color);
    // The round's stage outfit (transcript-outfits.cjs); only staged bubbles have a turn.
    const outfits = props.turn != null && character?.ref ? stageViews.transcriptOutfits : null;
    const outfitKey = React.useSyncExternalStore(outfits ? outfits.subscribe(props.sessionId, props.turn) : () => () => {}, () => outfits ? outfits.outfit(props.sessionId, props.turn, props.para, character.ref) : null);
    const media = useBubbleMedia(props.sessionId, character, segment.mood, moods, visible, outfitKey);
    return h("div", { ref:row, className: "fork-bubble" + (segment.thought ? " fork-bubble-thought" : ""), style: { "--bubble-color": color, "--bubble-name-ink": figureName ? color : undefined, visibility: props.speakerColors?.pending(segment) ? 'hidden' : undefined }, "data-alias": segment.alias },
        h("div", { className: "fork-bubble-portrait" },
            h(BubbleAvatar, { media, mood: segment.mood, moodLabel: badge?.label, name, alias: character?.alias, zoomable: true,
                initial: character?.avatarMedia?.default ? "" : figureInitial(name), color:imageColor }),
            props.voice ? h(VoiceButton, { voice: props.voice }) : null),
        h("div", { className: "fork-bubble-body" },
            h("div", { className: "fork-bubble-head" },
                h("span", { key: figureName ? "figure" : "plain", className: "fork-bubble-name" }, chars.map(function (ch, index) {
                    const accent = index === 0 || index === 2;
                    return h("span", { key: index, className: index === 0 ? "fork-bubble-ch" : index === 2 ? "fork-bubble-cs" : undefined, "data-figure-ink": accent && figureName ? "4.5" : undefined }, ch);
                })),
                badge ? h("span", { className: "fork-bubble-mood" + (badge.color ? "" : " is-neutral"), style: badge.color ? { "--mood-color": badge.color } : undefined }, badge.label) : null),
            h("div", { className: "fork-bubble-text" },
                // Inner thoughts read as a parenthesised aside, not italics.
                h("span", { className: "fork-bubble-line" }, segment.thought ? "（" + segment.text.replace(/^[（(]|[）)]$/g, "") + (segment.streaming ? "" : "）") : segment.text),
                // 「从这里进入舞台」 after the last character of the line (StageParagraph); rendered here, not portalled.
                props.enter || null)));
}

function TavernPluginDialogueBubbles({sessionId, owner, lines}) {
    const h = React.createElement;
    const segments = React.useMemo(() => lines.map(line => ({...line, kind: line.name ? 'bubble' : 'markdown'})), [lines]);
    const select = React.useMemo(() => bubbleMessageSelector(segments), [segments]);
    const config = useBubbles(sessionId, true, select)?.config;
    const held = React.useSyncExternalStore(voiceChannel.subscribe, voiceChannel.held);
    const activeStage = React.useSyncExternalStore(galActive.subscribe, galActive.get);
    const stageAvailable = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
    const canReplay = !held && activeStage !== sessionId && config?.voice?.enabled !== false;
    React.useSyncExternalStore(voicePlayer.subscribe, () => {
        const playing = voicePlayer.get();
        return playing?.owner === owner ? JSON.stringify([playing.id, playing.loading, playing.error, playing.audio?.paused]) : '';
    });
    React.useEffect(() => () => { if (voicePlayer.get()?.owner === owner) voicePlayer.stopPlayback(); }, [owner, canReplay]);
    return h('div', {className:'fork-bubbles'}, segments.map(segment => {
        const {id, recording, text} = segment;
        if (segment.kind !== 'bubble') return h('p', {key:id, className:'dsh-tavern-colored-markdown'}, text);
        const voice = recording && canReplay ? {id, owner, sessionId, recorded:true, player:voicePlayer.get(),
            click() { forkLipSync.wake(); void voicePlayer.playRecording(recording, {id, owner, cacheKey:JSON.stringify([owner, id, recording])}); }} : null;
        const enter = stageAvailable && segment.stageTarget
            ? h(StageEnterHere, {sessionId, target:segment.stageTarget}) : null;
        const row = h(BubbleRow, {key:id, sessionId, segment, config, voice, enter});
        return enter ? h(StageParagraph, {key:id}, row) : row;
    }));
}

// Drop-in for TavernColoredMarkdown on assistant prose.
// freeze the entire consumer, including Markdown and voice hooks.
function BubblePublication(props) {
    const active = React.useSyncExternalStore(galActive.subscribe, galActive.get);
    const cached = React.useRef(null);
    // Hidden under its session's full-screen stage only. A text with no session (the opening
    // preview, "") must not match the idle store, which is "" too.
    if (!props.sessionId || active !== props.sessionId || props.voicePreview) cached.current = React.createElement(BubbleContent, props);
    return cached.current;
}
// Thoughts use the bundled Noto Serif SC, registered on first use as --fork-font-thought; until then (or without
// the font library) the CSS falls back to system serifs.
let thoughtFace = null;
function useThoughtFace(shown) {
    React.useEffect(() => {
        if (!shown || thoughtFace) return;
        thoughtFace = tavernFonts.ensure("noto-serif-sc").then(font => {
            if (font) document.body.style.setProperty("--fork-font-thought", JSON.stringify(font.family));
        }, () => {});
    }, [shown]);
}
function BubbleContent(props) {
    const h = React.createElement;
    const text = String(props.text || "");
    const has = text.indexOf("@bubble") >= 0;
    const segments = React.useMemo(() => parseBubbles(text, props.streaming), [text, props.streaming]);
    useThoughtFace(segments.some(segment => segment.thought));
    const select = React.useMemo(() => bubbleMessageSelector(segments), [segments]);
    // Bubbles off for the card (view.stage.dialogue): settings are fetched only for @bubble text, whose rows still need
    // names and avatars. Settings pages pass their own flag.
    const dialogue = useStageDialogue(props.sessionId);
    const data = useBubbles(props.sessionId, has || dialogue && Boolean(props.voiceScope), select);
    const match = /^(\d+):(\d+)(?::plugin:\d+)?$/.exec(String(props.voiceScope || ""));
    const source = props.stageSource;
    const stageSuperseded = Boolean(props.stageSuperseded || source && (source.superseded || galIsSuperseded(source.view, source.nativeTurn, match && Number(match[1]))));
    props = Object.assign({}, props, { stageSuperseded, stageOrder: source && source.order,
        voiceScope: source && match ? props.voiceScope + ":" + source.nodeId : props.voiceScope,
        interrupted: props.interrupted || stageSuperseded });
    const activeStage = React.useSyncExternalStore(galActive.subscribe, galActive.get);
    const transcript = React.useRef(null);
    const markdownProps = Object.assign({}, props, { stageTranscript: !props.voicePreview });
    delete markdownProps.sessionId;
    delete markdownProps.voiceScope;
    delete markdownProps.stageParaBase;
    delete markdownProps.stageParaOffset;
    delete markdownProps.stageSource;
    delete markdownProps.stageOrder;
    delete markdownProps.stageSuperseded;
    delete markdownProps.interrupted;
    const config = data && data.config || null;
    const speakerColors = useResolvedSpeakerColors(props.sessionId, config, config?.temporarySpeakerColors, segments);
    const voice = useVoiceBubbles(props, segments, data && data.cardPath, config);

    const enter = props.staged && match && config && config.enabled && !props.voicePreview && !stageSuperseded;
    // a chunk changes the session map, not every historical paragraph's offset.
    // Subscribe to the scalar offset so hidden chat messages do not all re-render while streaming.
    const fragmentOffset = Number(props.stageParaOffset) || 0;
    const localBase = (Number(props.stageParaBase) || 0) + fragmentOffset;
    const sourceRef = React.useRef({match,source,enter,localBase,fragmentOffset}); sourceRef.current = {match,source,enter,localBase,fragmentOffset};
    // `staged` is fixed for this mount (BubbleSafePublication keys on it), so the hook order is stable.
    const base = !props.staged ? localBase : useStageSelector(props.sessionId, state => {
        const {match,source,enter,localBase,fragmentOffset} = sourceRef.current;
        if (!enter) return localBase;
        let count = 0;
        for (const part of state.textIndex.get(Number(match[1]))?.parts || []) {
            if (part.index === Number(match[2]) && (!source || part.nodeId === source.nodeId)) return count + fragmentOffset;
            count += part.units.length;
        }
        return localBase;
    });
    // Keep the transcript DOM for scroll restoration without rendering behind the stage.
    if (!activeStage || props.voicePreview) transcript.current = h(BubbleMarkdown, { props, markdownProps, has, enter, segments, base, config, speakerColors, voice, turn: match && Number(match[1]) });
    return transcript.current;
}
// Config is JSON data. Keep only this message's roster and rendering/voice settings;
// a renewal or an edit to a different character must not wake this publication.
function bubbleMessageSelector(segments) {
    const speakers = segments.filter(segment => segment.kind === "bubble");
    let signature, selected;
    return data => {
        const config = data?.config, colors = data?.temporarySpeakerColors;
        const next = data ? { cardPath: data.cardPath, config: config ? {
            enabled: config.enabled, voice: config.voice, moods: config.moods, emotions: config.emotions,
            characters: [...new Set(speakers.map(segment => bubbleCharacter(config,segment)).filter(Boolean))],
            temporarySpeakerColors: colors && Object.fromEntries(speakers.map(segment => bubbleCharacter(config,segment)?.alias ?? segment.alias).map(key => [key, colors[key]]).filter(([,color]) => typeof color === 'string'))
        } : null } : null;
        const key = JSON.stringify(next);
        if (key !== signature) { signature = key; selected = next; }
        return selected;
    };
}
function bubbleShallowEqual(a, b) {
    if (Object.is(a, b)) return true;
    return !!a && !!b && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => Object.hasOwn(b, key) && Object.is(a[key], b[key]));
}
function bubblePublicationEqual(a, b) {
    return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => {
        if (!Object.hasOwn(b, key)) return false;
        if (Object.is(a[key], b[key])) return true;
        if (key === "codeLabels") return bubbleShallowEqual(a[key], b[key]);
        if (key === "labels") return !!a.labels && !!b.labels && bubbleShallowEqual({ ...a.labels, code: null }, { ...b.labels, code: null }) && bubbleShallowEqual(a.labels && a.labels.code, b.labels && b.labels.code);
        if (key !== "stageSource" || !a.stageSource || !b.stageSource) return false;
        const x = a.stageSource, y = b.stageSource, turn = Number(String(a.voiceScope).split(":")[0]);
        return x.nodeId === y.nodeId && x.nativeTurn === y.nativeTurn && x.order === y.order &&
            Boolean(x.superseded || galIsSuperseded(x.view, x.nativeTurn, turn)) === Boolean(y.superseded || galIsSuperseded(y.view, y.nativeTurn, turn));
    });
}
// 外观 → 正文排版：模型常常把一整轮正文写成一整块（句子之间只有软换行，甚至没有换行），
// CommonMark 把软换行当空格，整块就挤成一大段。这里只在把文字交给 Markdown 之前按句子重新分段
// （features/prose-layout.js）；段落编号、配音和舞台定位仍按原文本算，@ 台词行原样交给对白气泡。
function bubbleProseText(text, streaming) {
    const value = String(text === undefined || text === null ? "" : text);
    // DSH 的流式 Markdown 解析器要求输入只追加，分段可能改写已显示的前缀。
    return streaming !== true && typeof layoutTavernProseText === "function" ? layoutTavernProseText(value) : value;
}
// 外观页改完排版，已经画出来的正文要按新设置重画。舞台自带的构建没有这份设置时保持原样。
function useBubbleProseLayout() {
    return typeof useTavernProseLayoutRevision === "function" ? useTavernProseLayoutRevision() : 0;
}
// Every story paragraph renders through the bubble/stage publication. A failure there must not take the text with it:
// the plain transcript stands in, and the error goes to the error panel.
function BubbleSafePublication(props) {
    const enabled = React.useSyncExternalStore(galStageAvailable.subscribe, galStageAvailable.get);
    useBubbleProseLayout();
    const plain = Object.assign({}, props, { text: bubbleProseText(props.text, props.streaming) });
    for (const key of ["sessionId", "voiceScope", "stageParaBase", "stageParaOffset", "stageSource", "stageOrder", "stageSuperseded", "interrupted"]) delete plain[key];
    const staged = Boolean(enabled && stageViews);
    // @bubble lines are body text: with the stage off they still render as bubble rows (name, avatar), never raw.
    if (!staged && String(props.text || "").indexOf("@bubble") < 0) return React.createElement(TavernColoredMarkdown, plain);
    return tavernStageBoundary(tavernT("stageBubbles.147374a9"), React.createElement(BubblePublication, Object.assign({}, props, { staged, key: staged ? "stage" : "body" })), React.createElement(TavernColoredMarkdown, plain));
}
let bubblePublicationMemo;
function bubblePublicationType() {
    // Keep the factory's non-React document builders usable without mounting chat.
    return bubblePublicationMemo || (bubblePublicationMemo = React.memo(BubbleSafePublication, bubblePublicationEqual));
}

function BubbleMarkdown({ props, markdownProps, has, enter, segments, base, config, speakerColors, voice, turn }) {
    const h = React.createElement;
    if (!has && !enter) return h(TavernColoredMarkdown, Object.assign({}, markdownProps, { text: bubbleProseText(markdownProps.text, markdownProps.streaming) }));
    const paragraphs = galParagraphs([{ segments }], base);
    return h("div", { className: "fork-bubbles" }, segments.map(function (segment, index) {
        if (segment.kind === "markdown") {
            if (!enter) return h(TavernColoredMarkdown, Object.assign({}, markdownProps, { key: "m" + index, text: bubbleProseText(segment.text, markdownProps.streaming) }));
            const units = paragraphs.filter(unit => unit.index === index);
            return h(StageMarkdown, { key: "m" + index, sessionId: props.sessionId, turn, base: units.length ? units[0].para - 1 : base, text: segment.text,
                markdownProps: Object.assign({}, markdownProps, { text: segment.text }) });
        }
        const para = enter ? paragraphs.find(unit => unit.index === index).para : 0;
        const row = h(BubbleRow, { sessionId: props.sessionId, segment: segment, config: config, speakerColors, voice: voice[index], turn: enter ? turn : null, para,
            enter: enter ? h(StageEnterHere, { sessionId: props.sessionId, turn, para }) : null });
        return enter ? h(StageParagraph, { key: "b" + index, sessionId: props.sessionId, turn, para }, row) : h(React.Fragment, { key: "b" + index }, row);
    }));
}

// Voice chip on a roster card; opens a small listbox of the voices the TTS service offers.
// Each voice shows the portrait of the roster character with the same alias when there is one.
// The same chip + menu serves the portrait (Live2D) library.
function BubbleLibraryPicker(props) {
    const h = React.createElement;
    const [open, setOpen] = React.useState(false);
    const [color, setColor] = React.useState("");
    const [query, setQuery] = React.useState("");
    const [activeOption,setActiveOption]=React.useState(0);
    const root = React.useRef(null);
    const trigger = React.useRef(null);
    const menu = React.useRef(null);
    // the ✓ in the character's image colour keeps 3:1 on the menu (lightness only).
    useFigureTextContrast(React, menu, open && Boolean(color), color, query, props.value);
    const listId = React.useId();
    const found = props.entries.find(entry => entry.id === props.value);
    const current = found && !found.retired ? found : null;
    // Keep an unknown or retired saved binding visible instead of silently showing “none”.
    const options = [{ id: "", label: props.noneLabel, note: props.noneNote }]
        .concat(props.entries.filter(entry => !entry.retired),
            props.value && !current ? [{ id: props.value, label: found ? found.label : props.value, note: found ? tavernT("common.6c7dcbb7") : props.missingNote, missing: true }] : []);
    // The menu floats in <body> (FloatingPanel), so "outside" means outside both the trigger and the menu.
    React.useEffect(function () {
        if (!open) return;
        function outside(event) { if (root.current && !root.current.contains(event.target) && !(menu.current && menu.current.contains(event.target))) setOpen(false); }
        document.addEventListener("pointerdown", outside, true);
        const node = !props.searchable && menu.current && menu.current.querySelector("[aria-selected='true']");
        if (node) node.focus({ preventScroll: true });
        return () => document.removeEventListener("pointerdown", outside, true);
    }, [open]);
    React.useEffect(()=>{if(props.searchable&&open)menu.current?.children[activeOption]?.scrollIntoView({block:'nearest'});},[open,activeOption,query]);
    function toggle() {
        // The floating menu keeps the character's colour (it no longer inherits it from the editor).
        if (!open && root.current && typeof getComputedStyle === "function") setColor(getComputedStyle(root.current).getPropertyValue("--bubble-color").trim());
        setQuery(""); setOpen(!open);
    }
    function choose(id) { setOpen(false); if (id !== props.value) props.onChange(id); if (trigger.current) trigger.current.focus(); }
    function onKey(event) {
        const items = menu.current ? Array.from(menu.current.querySelectorAll("[role='option']")) : [];
        const at = items.indexOf(document.activeElement);
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); choose(props.value); }
        else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); const next = items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]; if (next) next.focus(); }
        else if (event.key === "Tab") { event.preventDefault(); choose(props.value); } // back to the trigger, not <body>
    }
    if(props.searchable) {
        const filtered=options.filter(option=>!option.id||[option.id,option.label,option.group].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
        const at=Math.min(activeOption,filtered.length-1);
        return h('div',{className:'fork-voice-combobox',ref:root},
            h('input',{ref:trigger,role:'combobox','aria-label':props.ariaPrefix,'aria-autocomplete':'list','aria-expanded':open&&!props.disabled,'aria-controls':listId,'aria-activedescendant':open?listId+'-'+at:undefined,disabled:props.disabled,
                placeholder:props.disabled?tavernT("stageBubbles.a4d284cf"):props.noneLabel,value:props.disabled?(props.value?tavernT("stageBubbles.ab802a6e", { p0: props.value }):tavernT("stageBubbles.a4d284cf")):open?query:(current?.label||props.value||props.noneLabel),
                onFocus:()=>{setQuery('');setActiveOption(0);setOpen(true);},onChange:event=>{setQuery(event.target.value);setActiveOption(0);setOpen(true);},
                onKeyDown:event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();setOpen(true);setActiveOption((at+(event.key==='ArrowDown'?1:filtered.length-1))%filtered.length);}else if(event.key==='Enter'&&open){event.preventDefault();choose(filtered[at].id);}else if(event.key==='Escape'||event.key==='Tab')setOpen(false);}}),
            open&&!props.disabled?h('div',{id:listId,role:'listbox',className:'fork-voice-combobox-list',ref:menu},filtered.map((option,index)=>h('button',{type:'button',id:listId+'-'+index,key:option.id,role:'option','aria-selected':index===at,tabIndex:-1,onMouseDown:event=>event.preventDefault(),onClick:()=>choose(option.id)},option.label,option.group?' · '+option.group:'',option.id?' · '+option.id:''))):null);
    }
    function badge(option) {
        if (!option.id) return h("span", { className: "fork-voice-option-badge is-none" }, h(Icon, { name: props.noneIcon, size: 15 }));
        const src = props.badgeImage ? props.badgeImage(option) : "";
        return h("span", { className: "fork-voice-option-badge" + (option.kind === "clone" ? " is-clone" : "") }, src ? h("img", { src: src, alt: "" }) : null);
    }
    return h("div", { className: "fork-voice-picker" + (open ? " is-open" : ""), ref: root, onKeyDown: open ? onKey : undefined },
        h("button", { ref: trigger, type: "button", className: "fork-bubble-voice-pick" + (props.value ? " is-bound" : "") + (props.value && !current ? " is-missing" : ""),
            "aria-label": props.ariaPrefix + "：" + (current ? current.label : props.value ? tavernT("common.f0e44861", { p0: props.value }) : props.noneLabel), "aria-haspopup": "listbox", "aria-expanded": open, "aria-controls": open ? listId : undefined,
            title: current ? props.titlePrefix + "：" + current.label : props.pickTitle, onClick: toggle },
            h(Icon, { name: props.value ? props.icon : props.noneIcon }), props.value ? h("span", null, current ? current.label : found ? found.label : props.value) : null, h(Icon, { name: "chevron", size: 12 })),
        open ? h(FloatingPanel, { anchor: trigger, popRef: menu, className: "fork-voice-menu", role: "listbox", id: listId, "aria-label": props.menuLabel, minWidth: 260, style: color ? { "--bubble-color": color } : undefined },
            h("div", { className: "fork-voice-menu-title", "aria-hidden": true }, h(Icon, { name: "globe", size: 12 }), props.menuTitle),
            // Long lists (the portrait library has dozens of outfits): a filter box and a scrolling list with group headings.
            options.length > 8 ? h(SearchBox, { bare: true, inputClassName: "fork-voice-menu-search", value: query, placeholder: tavernT("stageBubbles.c85d9132"), label: tavernT("common.f0409080"), autoFocus: true, onChange: setQuery, onKeyDown: e => { if (e.key === "ArrowDown") { e.preventDefault(); const first = menu.current && menu.current.querySelector("[role='option']"); if (first) first.focus(); } } }) : null,
            h("div", { className: "fork-voice-menu-list" }, options.filter(option => !query.trim() || !option.id || String(option.label).includes(query.trim()) || String(option.group || "").includes(query.trim())).map(function (option, index, list) {
                const heading = option.group && (index === 0 || list[index - 1].group !== option.group) ? h("div", { key: "g:" + option.group, className: "fork-voice-menu-group", "aria-hidden": true }, option.group) : null;
                return [heading, h("button", { key: option.id || "none", type: "button", role: "option", "aria-selected": option.id === props.value, className: "fork-voice-option" + (option.missing ? " is-missing" : ""),
                onClick: () => choose(option.id) },
                badge(option),
                h("span", { className: "fork-voice-option-text" }, h("b", null, option.group ? option.short || option.label : option.label), option.note ? h("small", null, option.note) : null),
                option.id === props.value ? h("span", { className: "fork-voice-option-check", "data-figure-ink": "3" }, h(Icon, { name: "check", size: 15 })) : null)];
            })),
            h("button", { type: "button", className: "fork-voice-menu-foot", onClick: function () {
                setOpen(false);
                // Inside the Characters modal the foot opens the 素材库 at this kind; elsewhere it scrolls to the library.
                if (props.onFoot) { props.onFoot(); return; }
                const library = typeof document !== "undefined" && document.querySelector(props.footTarget);
                if (library) library.scrollIntoView({ block: "start", behavior: "smooth" });
            } }, props.footLabel)) : null);
}

// Portrait chip: which Live2D model the galgame stage uses for this character.
function BubblePortraitPicker(props) {
    return React.createElement(BubbleLibraryPicker, {
        value: props.value, onChange: props.onChange, onFoot: props.onFoot, icon: "figure", noneIcon: "figure-off",
        // Grouped by character; this character's own outfits first.
        entries: (props.models || []).map(model => ({ id: model.id, label: model.label, group: modelOwner(model.label), short: outfitName(model.label), note: model.kind === "static" ? tavernT("stageBubbles.3e6b6a36") : "Live2D", retired: model.retired, kind: model.kind, thumb: portraitThumb(model) }))
            .sort((a, b) => (b.group === props.owner) - (a.group === props.owner)),
        noneLabel: tavernT("stageBubbles.9e29965d"), noneNote: tavernT("stageBubbles.6dd50189"), missingNote: tavernT("stageBubbles.34a2e02f"),
        ariaPrefix: tavernT("stageBubbles.2208cb66"), titlePrefix: tavernT("assetPackFigureUi.3ba83ed2"), pickTitle: tavernT("stageBubbles.75f85b91"), menuLabel: tavernT("stageBubbles.27425624"), menuTitle: tavernT("stageBubbles.30174de6"),
        footTarget: ".fork-portrait-library", footLabel: props.footLabel || tavernT("stageBubbles.b198705b"),
        badgeImage: option => option.thumb || "",
    });
}
// Outfits: the default portrait plus extra outfits; the stage director picks one per scene.
// A model label like 「鹿目圆（魔法少女）」 gives the outfit name 「魔法少女」.
function outfitName(label) { const match = /[（(]([^）)]+)[）)]\s*$/.exec(String(label || "")); return (match ? match[1] : String(label || "")).slice(0, 12); }
function portraitOwner(item, models) { const bound = (models || []).find(model => model.id === item.portrait); return bound ? modelOwner(bound.label) : item.name; }
function portraitThumb(model) { return model ? (model.kind === "static" ? (model.images && model.images.default) || "" : model.thumb || "") : ""; }
function modelOwner(label) { return String(label || "").replace(/[（(][^）)]*[）)]\s*$/, "").trim(); }
function BubbleOutfits(props) {
    const h = React.createElement;
    const item = props.item, models = props.models || [];
    const base = models.find(model => model.id === item.portrait);
    if (!base) return null;
    const owner = modelOwner(base.label);
    const outfits = item.outfits || [];
    const used = new Set([item.portrait].concat(outfits.map(outfit => outfit.model)));
    const same = models.filter(model => !used.has(model.id) && !model.retired && modelOwner(model.label) === owner);
    const others = models.filter(model => !used.has(model.id) && !model.retired && modelOwner(model.label) !== owner);
    const defaultLabel = item.outfitLabel || outfitName(base.label) || tavernT("common.c8d09cf9");
    function add(id) {
        const model = models.find(entry => entry.id === id);
        if (!model) return;
        let label = outfitName(model.label) || model.label, n = 2;
        while (label === defaultLabel || outfits.some(outfit => outfit.label === label)) label = outfitName(model.label) + n++;
        props.onChange({ outfitLabel: defaultLabel, outfits: outfits.concat([{ label, model: id }]) });
    }
    return h("div", { className: "fork-outfits", "aria-label": tavernT("common.931a5af2") },
        h("span", { className: "fork-outfits-title", title: tavernT("stageBubbles.7849232e") }, h(Icon, { name: "figure", size: 13 }), tavernT("common.931a5af2")),
        h("span", { className: "fork-outfit is-default", title: tavernT("stageBubbles.b310c502", { p0: base.label }) }, defaultLabel, h("small", null, tavernT("common.c8d09cf9"))),
        outfits.map((outfit, index) => h("span", { key: outfit.label, className: "fork-outfit", title: (models.find(model => model.id === outfit.model) || {}).label || outfit.model },
            outfit.label,
            h("button", { type: "button", "aria-label": tavernT("stageBubbles.5694c7c2", { p0: outfit.label }), onClick: () => props.onChange({ outfits: outfits.filter((_, i) => i !== index) }) }, "×"))),
        same.length || others.length ? h("label", { className: "fork-outfit-add", title: tavernT("stageBubbles.6b3df27e") },
            h(Icon, { name: "plus", size: 12 }),
            h("select", { value: "", "aria-label": tavernT("assetPackFigureUi.f0ec85b3"), onChange: e => add(e.target.value) },
                h("option", { value: "" }, tavernT("assetPackFigureUi.f0ec85b3")),
                same.length ? h("optgroup", { label: owner }, same.map(model => h("option", { key: model.id, value: model.id }, outfitName(model.label)))) : null,
                others.length ? h("optgroup", { label: tavernT("stageBubbles.3e8aeb51") }, others.map(model => h("option", { key: model.id, value: model.id }, model.label))) : null)) : null);
}

// refresh only native-owned projections, preserving unfinished character edits.
function bubbleRefreshAssets(draft, config, append) {
    if (!draft || !config) return draft;
    const matched = new Set();
    const characters = draft.characters.map(item => {
        const source = bubbleCharacter(config, item);
        if (!source) return item;
        matched.add(source.alias);
        return { ...item, avatarMedia: source.avatarMedia, assetAlias: source.assetAlias || source.alias };
    });
    if (append) characters.push(...config.characters.filter(item => !matched.has(item.alias)));
    return { ...draft, characters };
}

// dialogue options share the native Engine CAS owner, not card files.
// 舞台设置 › 提示词 edits the global 对白格式 (engine dialogue.injection) in place; the
// card owns its bubble switch and emotions (there is no 正文语言: the story is Chinese, bubble-line.cjs). One serial writer per session: each save reads the newest engine revision, replaces only `injection`, then
// republishes the shared dialogue store (every open view of the card follows).
const dialogueInjectionWrites = new Map();
function saveDialogueInjection(sessionId, change) {
    const run = (dialogueInjectionWrites.get(sessionId) || Promise.resolve()).catch(() => {}).then(async () => {
        const current = await rpc('getAssetEngineSettings', {}, sessionId), dialogue = current.values.dialogue;
        await rpc('saveAssetEngineSettings', { expectedRevision: current.revision, patch: { dialogue: { ...dialogue, injection: change(dialogue.injection) } } }, sessionId);
        const data = await rpc('getDialogueBubbles', {}, sessionId);
        bubbleStore.set(sessionId, data);
        return data;
    });
    dialogueInjectionWrites.set(sessionId, run);
    return run;
}
// 恢复默认: the host's default template and no extra request; the worldbook placement stays where the user put it.
// The 对白格式 editor (BubblePromptEditor) over the session's dialogue data. Its 「角色 ↗」 shows the page's 素材包 (stage setup wizard: the 人物 section is gone).
function StageDialogueEditor({ sessionId, onClose }) {
    const data = useBubbles(sessionId, true), askConfirm = useTavernConfirm(sessionId);
    if (!data) return null;
    const ctx = { sessionId, data, draft: data.config, askConfirm,
        save: next => saveDialogueInjection(sessionId, () => next.injection).catch(error => { try { tavernErrorHub.report(tavernT("stageBubbles.dad12547"), error); } catch (_) { console.warn('保存对白格式', error); } }),
        openModal: () => { if (typeof document !== 'undefined') document.querySelector('.ap-stage .ap-pack-section')?.scrollIntoView({ block: 'center' }); } };
    return React.createElement(BubblePromptEditor, { ctx, onClose });
}
