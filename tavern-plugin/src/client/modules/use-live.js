		function useLiveTavernView(sessionId, revision, paths, subscribeOptions) {
            const dependencyKey = JSON.stringify(paths);
            const deferLoad = subscribeOptions && subscribeOptions.deferLoad === true;
			const subscribe = React.useCallback(function (notify) { return liveTavernView.subscribe(sessionId, notify, paths, { deferLoad: deferLoad }); }, [sessionId, dependencyKey, deferLoad]);
			const snapshot = React.useCallback(function () { return liveTavernView.getSnapshot(sessionId); }, [sessionId]);
			const state = React.useSyncExternalStore(subscribe, snapshot, snapshot);
			const previous = React.useRef({ sessionId: sessionId, revision: revision });
			React.useEffect(function () {
				const last = previous.current;
				previous.current = { sessionId: sessionId, revision: revision };
				if (last.sessionId === sessionId && last.revision !== revision) liveTavernView.invalidate(sessionId);
			}, [sessionId, revision]);
			return state;
		}
