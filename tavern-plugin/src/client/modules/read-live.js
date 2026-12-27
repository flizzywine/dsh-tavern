		function readSessionViewAfterLive(sessionId) {
			const ready = function (state) { return state.phase === "ready" || state.phase === "unavailable" || state.phase === "retrying"; };
			const wait = ready(liveTavernView.getSnapshot(sessionId)) ? Promise.resolve() : new Promise(function (resolve) {
				let stop = null, done = false;
				const timer = window.setTimeout(finish, 10000);
				function finish() { if (done) return; done = true; window.clearTimeout(timer); if (stop) stop(); resolve(); }
				stop = liveTavernView.subscribe(sessionId, function (state) { if (ready(state)) finish(); });
				if (done) stop();
			});
			return wait.then(function () { return rpc("getSession", { sessionId: sessionId }, sessionId); });
		}
