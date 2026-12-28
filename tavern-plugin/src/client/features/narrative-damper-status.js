// 游玩楼层「叙事阻尼器」生效状态胶囊、可展开裁定详情面板与 MVU 变量回执钳制摘要（视图由 src/ui/chat/NarrativeDamperStatus.tsx 提供）。

function tavernDamperOutcomeForMessage(message) {
	if (!message || typeof message !== 'object' || message.greeting === true) return null
	const swipeId = Math.max(0, Number(message.swipeId) || 0)
	const raw = Array.isArray(message.narrativeDamper)
		? (message.narrativeDamper[swipeId] || message.narrativeDamper[0] || null)
		: (message.narrativeDamper && typeof message.narrativeDamper === 'object' ? message.narrativeDamper : null)
	if (raw && typeof raw === 'object') return raw
	const legacyPlain = Array.isArray(message.damperState)
		? (message.damperState[swipeId] || message.damperState[0] || null)
		: (message.damperState && typeof message.damperState === 'object' ? message.damperState : null)
	if (legacyPlain && typeof legacyPlain === 'object') {
		return {
			status: 'applied',
			source: 'legacy-plain',
			rulingTier: 'legacy_plain',
			plainState: { after: legacyPlain }
		}
	}
	const receiptDamper = message.mvu && message.mvu.receipt && message.mvu.receipt.damper
	if (receiptDamper && typeof receiptDamper === 'object') {
		return {
			status: 'applied',
			source: 'receipt',
			mode: receiptDamper.mode || 'balanced',
			rulingTier: receiptDamper.rulingTier || 'full_accept',
			deltaBudget: receiptDamper.deltaBudget || 'micro_step',
			leverageScore: Number(receiptDamper.leverageScore) || 1,
			explicitSceneShift: receiptDamper.explicitSceneShift === true,
			clampMvuDelta: receiptDamper.clampEnabled !== false
		}
	}
	return null
}

function useTavernFloorDamperReceipt(sessionId, turn, fallbackReceipt, visibility) {
	const validTurn = Number.isInteger(turn) && turn > 0 && Boolean(sessionId)
	const live = validTurn && typeof useLiveTavernView === 'function'
		? useLiveTavernView(sessionId, 'story-damper:' + String(turn),
			[['$mvuReceiptTurn', String(turn)], ['$settlementOwner', String(turn)], ['$receiptBusy']])
		: null
	const liveReceipt = validTurn && live && live.view && typeof tavernMvuReceiptForTurn === 'function'
		? tavernMvuReceiptForTurn(live.view, turn)
		: null
	const raw = liveReceipt || fallbackReceipt || null
	if (!raw) return null
	const vis = (live && live.view && live.view.mvuVisibility) || visibility || null
	return vis && typeof maskMvuReceipt === 'function' ? maskMvuReceipt(raw, vis) : raw
}

function TavernDamperClampedList(props) {
	return React.createElement(tavernModernUi.chat.TavernDamperClampedListUi, { items: props.items })
}

function StoryFloorDamperPill(props) {
	const receipt = useTavernFloorDamperReceipt(props.sessionId, props.turn, props.fallbackReceipt, props.visibility)
	return React.createElement(tavernModernUi.chat.StoryFloorDamperPillUi, {
		outcome: props.outcome,
		receipt,
		expanded: props.expanded,
		onToggle: props.onToggle
	})
}

function StoryFloorDamperPanel(props) {
	const receipt = useTavernFloorDamperReceipt(props.sessionId, props.turn, props.fallbackReceipt, props.visibility)
	return React.createElement(tavernModernUi.chat.StoryFloorDamperPanelUi, {
		outcome: props.outcome,
		receipt,
		hasMvu: props.hasMvu,
		streaming: props.streaming,
		mvuPending: props.mvuPending
	})
}

function DamperReceiptSummary(props) {
	return React.createElement(tavernModernUi.chat.DamperReceiptSummaryUi, { damper: props.damper })
}
