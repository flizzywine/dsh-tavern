		// 卡片工作台：输入框上方「关联对话」与「Guide 队列」控件（视图由 src/ui/workbenches/WorkbenchLinkedPlay.tsx 提供）
		function WorkbenchGuideQueuePanel(props) {
			return React.createElement(tavernModernUi.workbenches.WorkbenchGuideQueuePanelUi, {
				queue: props.queue,
				disabled: props.disabled,
				error: props.error,
				onSave: props.onSave,
				onClose: props.onClose
			});
		}

		function useWorkbenchLinkedPlay(sessionId, running, enabled) {
			const [state, setState] = React.useState({ linked: null, guideQueue: null, loaded: false });
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState("");
			const [guideOpen, setGuideOpen] = React.useState(false);

			const refresh = React.useCallback(function () {
				if (!enabled || !sessionId) return;
				rpc("getLinkedPlayChat", { sessionId: sessionId }, sessionId).then(function (result) {
					setState({
						linked: (result && result.linked) || null,
						guideQueue: (result && result.guideQueue) || null,
						loaded: true
					});
				}).catch(function () {});
			}, [enabled, sessionId]);

			React.useEffect(function () {
				setGuideOpen(false);
				setError("");
				if (!enabled || !sessionId) {
					setState({ linked: null, guideQueue: null, loaded: false });
					return;
				}
				refresh();
			}, [enabled, sessionId, refresh]);

			const wasRunning = React.useRef(false);
			React.useEffect(function () {
				if (wasRunning.current && !running && enabled) refresh();
				wasRunning.current = Boolean(running);
			}, [running, enabled, refresh]);

			React.useEffect(function () {
				if (!enabled || !sessionId) return;
				function onChanged(event) {
					if (tavernDataChangeAffects(event, ["sessions"], "")) refresh();
				}
				window.addEventListener("dsh-tavern-data-changed", onChanged);
				return function () { window.removeEventListener("dsh-tavern-data-changed", onChanged); };
			}, [enabled, sessionId, refresh]);

			async function selectPlayChat(item, title) {
				if (!item || !item.sessionId || busy) return;
				setBusy(true);
				setError("");
				try {
					const result = await rpc("attachPlayChatDebug", {
						targetSessionId: sessionId,
						sourceSessionId: item.sessionId,
						replace: true,
						title: title
					}, sessionId);
					setState({
						linked: (result && result.linked) || null,
						guideQueue: (result && result.guideQueue) || null,
						loaded: true
					});
					notifyTavernDataChanged(["sessions"], "workbench-linked-play");
				} catch (err) {
					setError(String(err && err.message || err));
				} finally {
					setBusy(false);
				}
			}

			async function detachPlayChat() {
				if (busy) return;
				setBusy(true);
				setError("");
				try {
					await rpc("detachPlayChat", { targetSessionId: sessionId }, sessionId);
					setState({ linked: null, guideQueue: null, loaded: true });
					setGuideOpen(false);
					notifyTavernDataChanged(["sessions"], "workbench-linked-play");
				} catch (err) {
					setError(String(err && err.message || err));
				} finally {
					setBusy(false);
				}
			}

			async function saveGuideQueue(items) {
				if (busy) return false;
				setBusy(true);
				setError("");
				try {
					const result = await rpc("setLinkedPlayChatGuideQueue", {
						sessionId: sessionId,
						items: items,
						expectedUsed: state.guideQueue ? state.guideQueue.usedCount : undefined
					}, sessionId);
					setState({
						linked: (result && result.linked) || state.linked,
						guideQueue: (result && result.guideQueue) || null,
						loaded: true
					});
					return true;
				} catch (err) {
					setError(String(err && err.message || err));
					refresh();
					return false;
				} finally {
					setBusy(false);
				}
			}

			return {
				linked: state.linked,
				guideQueue: state.guideQueue,
				busy: busy,
				error: error,
				guideOpen: guideOpen,
				setGuideOpen: setGuideOpen,
				selectPlayChat: selectPlayChat,
				detachPlayChat: detachPlayChat,
				saveGuideQueue: saveGuideQueue,
				refresh: refresh
			};
		}

		function WorkbenchLinkedPlayControls(props) {
			const ctrl = props.ctrl;
			if (!ctrl) return null;
			const pendingCount = ctrl.guideQueue && Array.isArray(ctrl.guideQueue.pending) ? ctrl.guideQueue.pending.length : 0;
			function openPlayPicker() {
				window.dispatchEvent(new CustomEvent("dsh-tavern-pick-play-chat", {
					detail: {
						linked: ctrl.linked,
						busy: ctrl.busy,
						onSelect: ctrl.selectPlayChat,
						onDetach: ctrl.detachPlayChat,
						onOpenPlayChat: props.onOpenPlayChat
					}
				}));
			}
			return React.createElement(tavernModernUi.workbenches.WorkbenchLinkedPlayControlsUi, {
				linked: ctrl.linked,
				pendingCount,
				busy: ctrl.busy,
				guideOpen: ctrl.guideOpen,
				onOpenPicker: openPlayPicker,
				onToggleGuide: function () {
					const next = !ctrl.guideOpen;
					ctrl.setGuideOpen(next);
					if (next) ctrl.refresh();
				}
			});
		}
