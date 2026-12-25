// Stored performance history follows session invalidations; it never changes the session.
function createStageBacklogHistory({React, read, subscribe}) {
    let disposed = false, signalRevision = 0, lastKinds = null;
    const releases = new Set(), signalListeners = new Set();
    function watch(sessionId, publish) {
        if (disposed) return () => {};
        let active = true, reading = false, dirty = false;
        async function refresh() {
            if (!active || disposed) return;
            if (reading) { dirty = true; return; }
            reading = true;
            try {
                const rev = signalRevision;
                const value = await read(sessionId);
                if (value?.kinds) lastKinds = value.kinds;
                if (active && !disposed) publish({turns:value.turns, kinds:value.kinds, signalRevision:rev});
            } catch { /* Preserve the last successful history on read failure. */ }
            finally {
                reading = false;
                if (active && !disposed && dirty) { dirty = false; void refresh(); }
            }
        }
        let stop;
        function release() {
            if (!active) return;
            active = false; releases.delete(release); stop?.();
        }
        releases.add(release);
        try {
            let subscribing = true;
            stop = subscribe(sessionId, () => {
                if (!subscribing && !disposed) {
                    signalRevision++;
                    for (const fn of [...signalListeners]) fn(signalRevision);
                }
                void refresh();
            });
            subscribing = false;
            publish(lastKinds ? {turns:null, kinds:lastKinds, signalRevision} : null);
            void refresh();
        } catch (error) { release(); throw error; }
        return release;
    }
    function useHistory(sessionId) {
        const [history,setHistory] = React.useState(() => (lastKinds ? {turns:null, kinds:lastKinds, signalRevision} : null));
        React.useEffect(() => watch(sessionId,setHistory), [sessionId]);
        return history;
    }
    function subscribeSignal(listener) {
        if (disposed || typeof listener !== 'function') return () => {};
        signalListeners.add(listener);
        return () => signalListeners.delete(listener);
    }
    return {watch, useHistory, signalRevision: () => signalRevision, subscribeSignal, dispose() {
        if (disposed) return;
        disposed = true;
        lastKinds = null;
        signalListeners.clear();
        const errors = [];
        for (const release of [...releases]) { try { release(); } catch (error) { errors.push(error); } }
        if (errors.length) throw new AggregateError(errors, 'Backlog history cleanup failed');
    }};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageBacklogHistory};
