// pack-projected audio; no catalogue owner.
// One page-wide one-shot player, with at most six concurrent sounds. Each file is fetched and decoded once into an
// AudioBuffer kept in a page-wide cache (the least recently played go first past STAGE_SFX_CACHE_BYTES of samples), and
// a shot is a buffer source on the mixer's bus: it sounds from the next audio render quantum. A media element first
// loads and starts its own pipeline, which on the host took 150-200 ms while the page was busy (a werewolf deal's
// shuffle lagged its animation by that much). preload(urls) decodes ahead, so a sound tied to a picture starts with it;
// a URL played before it is decoded sounds once decoding is done.
// A one-shot rings out across page turns, so a mis-tagged long asset is capped here, the single SE authority: it plays
// at most playMs, then fades out over fadeMs. The cap is laid on the audio clock, so a shot paused with the mixer while
// DSH Tavern is in the background keeps the rest of it.
const STAGE_SFX_CAP = Object.freeze({playMs: 10000, fadeMs: 500});
const STAGE_SFX_CACHE_BYTES = 64 * 1024 * 1024;
function createStageSfx({fetch, audio:forkStageAudio, foreground:forkForeground, matches:stageResourceMatches}) {
    let disposed = false;
    const subscriptions = new Set(), delays = new Set();
    function clean(items) {
        const errors = [];
        for (const fn of items) { try { fn(); } catch (error) { errors.push(error); } }
        if (errors.length) throw new AggregateError(errors, "Stage sound cleanup failed");
    }
    const listeners = new Set(), shots = new Set();
    const emit = () => listeners.forEach(fn => fn());
    const clamp = value => Math.max(0, Math.min(1, Number(value) || 0));
    let thunderUrl = "", lastThunder = 0;
    // url -> {decoding, buffer, bytes}; Map order is the play order, oldest first.
    const decoded = new Map();
    function load(url) {
        const known = decoded.get(url);
        if (known) { decoded.delete(url); decoded.set(url, known); return known.decoding; }
        const entry = {buffer: null, bytes: 0};
        entry.decoding = Promise.resolve().then(() => fetch(url))
            .then(response => response.ok ? response.arrayBuffer() : Promise.reject(new Error("Stage sound fetch failed: " + response.status)))
            .then(bytes => {
                const context = forkStageAudio.musicContext();
                if (!context) throw new Error("Web Audio unavailable");
                return context.decodeAudioData(bytes);
            })
            .then(buffer => {
                if (decoded.get(url) !== entry) return buffer;
                entry.buffer = buffer; entry.bytes = buffer.length * buffer.numberOfChannels * 4;
                let total = 0;
                for (const item of decoded.values()) total += item.bytes;
                for (const [key, item] of decoded) {
                    if (total <= STAGE_SFX_CACHE_BYTES || item === entry) break;
                    if (item.buffer) { decoded.delete(key); total -= item.bytes; }
                }
                return buffer;
            }, error => { if (decoded.get(url) === entry) decoded.delete(url); throw error; });
        decoded.set(url, entry);
        return entry.decoding;
    }
    function oneShot(url, gain, identity, ref, token, authored) {
        // A one-shot that would start while DSH Tavern is not in front is dropped, never queued (foreground.js);
        // one already sounding pauses with the mixer and resumes on return.
        if (disposed || !url || shots.size >= 6 || !forkForeground.isAudible()) return Promise.resolve();
        let finish;
        const completion = new Promise(resolve => { finish = resolve; });
        const shot = {resourceRef: ref, eventToken: token, source: null, envelope: null, route: null};
        shot.release = (event = "stop") => {
            if (!shots.delete(shot)) return;
            const {source, envelope, route} = shot;
            try { clean([
                () => { if (source) { source.onended = null; source.stop(); } },
                () => source?.disconnect(), () => envelope?.disconnect(),
                () => route?.release(event),
            ]); } finally { finish(); }
        };
        shots.add(shot);
        const start = buffer => {
            if (disposed || !shots.has(shot)) return;
            // decoded only after DSH Tavern went to the background: dropped like a shot that would start there
            if (!forkForeground.isAudible()) { shot.release(); return; }
            // The audio trace's source (audio-trace.cjs): authored.trace from the caller (a director event's op key,
            // the weather's thunder, a dice beat), else a plain SE.
            const trace = {reason: token != null ? 'event' : 'sfx', ref, label: authored?.name, ...authored?.trace};
            const route = forkStageAudio.bufferInput(authored?.layer === "ui" ? "ui" : "sfx", {loudness: authored?.loudness,
                gainDb: authored?.gainDb ?? 0, volume: authored?.volume, trace, url, identity, duration: buffer.duration});
            if (!route) { shot.release(); return; }
            const {context} = route, base = gain == null ? 1 : clamp(gain);
            const source = context.createBufferSource(), envelope = context.createGain();
            Object.assign(shot, {source, envelope, route});
            source.buffer = buffer; envelope.gain.value = base;
            source.connect(envelope); envelope.connect(route.input);
            const at = context.currentTime, capAt = at + STAGE_SFX_CAP.playMs / 1000;
            source.onended = () => shot.release("end");
            source.start(at);
            if (buffer.duration > STAGE_SFX_CAP.playMs / 1000) {
                envelope.gain.setValueAtTime(base, capAt);
                envelope.gain.linearRampToValueAtTime(0, capAt + STAGE_SFX_CAP.fadeMs / 1000);
                source.stop(capAt + STAGE_SFX_CAP.fadeMs / 1000);
            }
        };
        const ready = decoded.get(url);
        if (ready?.buffer) { decoded.delete(url); decoded.set(url, ready); start(ready.buffer); }
        else load(url).then(start, () => shot.release());
        return completion;
    }
    return {
        subscribe(fn) {
            if (disposed) return () => {};
            const notify = () => { if (!disposed && listeners.has(notify)) fn(); };
            const off = forkStageAudio.subscribe(notify);
            listeners.add(notify);
            const release = () => { if (!subscriptions.delete(release)) return; listeners.delete(notify); off(); };
            subscriptions.add(release);
            return release;
        },
        get: () => { const prefs = forkStageAudio.get(); return { volume: prefs.sfx, muted: !!prefs.muted.sfx }; },
        // media identity is distinct from each legitimate event/play.
        play(url, identity, ref, token, gain = 1, authored) { return oneShot(url, gain, identity, ref, token, authored); },
        // Fetch and decode these files now; settles when each is ready or has failed (a failed one is fetched again by its play).
        preload(urls) { return Promise.all([...new Set((urls || []).filter(Boolean))].map(url => load(url).then(() => true, () => false))); },
        stopToken(token) { clean([...shots].filter(shot => shot.eventToken === token).map(shot => shot.release)); },
        setThunder(url) { thunderUrl = url || ""; },
        thunder(strength) {
            const now = forkForeground.now();
            if (disposed || !thunderUrl || now - lastThunder < 2500) return;
            lastThunder = now;
            const url = thunderUrl;
            const timer = forkForeground.setTimeout(() => {
                if (!delays.delete(timer) || disposed) return;
                if (url === thunderUrl) oneShot(url, 0.55 + 0.35 * clamp(strength), undefined, undefined, undefined, {trace: {reason: 'weather-thunder'}});
            }, 250 + Math.random() * 900);
            delays.add(timer);
        },
        stop(scope) {
            if (!scope || scope.authority) thunderUrl = "";
            clean([...shots].filter(shot => !scope || stageResourceMatches(shot.resourceRef,scope)).map(shot => shot.release));
            emit();
        },
        setVolume(value) { forkStageAudio.setVolume("sfx", value); },
        toggleMute() { forkStageAudio.toggleMute("sfx"); },
        dispose() {
            if (disposed) return;
            disposed = true;
            thunderUrl = "";
            const pending = [...delays]; delays.clear();
            clean([...subscriptions, ...pending.map(timer => () => forkForeground.clearTimeout(timer)), ...[...shots].map(shot => shot.release)]);
            decoded.clear();
        }
    };
}
if (typeof module !== "undefined" && typeof window === "undefined") module.exports = {createStageSfx, STAGE_SFX_CAP};
