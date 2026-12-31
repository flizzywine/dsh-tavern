function installTavernHostChatFlow(slots, renderFlow) {
	const key = 'conversation.chat.flow'
	return slots.inject(key, function () {
		let activeEntry = null, activeNative = null, dispose = null, installing = false, stopped = false
		function detach() {
			const current = dispose
			dispose = null
			activeEntry = null
			activeNative = null
			if (current) current()
		}
		function install() {
			if (stopped || installing) return
			const currentEntries = slots.entries(key)
			const entries = currentEntries.filter(entry => entry.component && (entry !== activeEntry || entry === activeNative))
			const expanded = entry => entry.children ?? entry.options?.children
			const native = entries.find(entry => (entry.options?.priority ?? 0) >= 0
				&& expanded(entry)?.['conversation.chat.node'])
				|| entries.find(entry => expanded(entry)?.['conversation.chat.node'])
				|| entries[0]
			// A fallback can stay registered while the native declaration returns.
			if (native === activeNative && currentEntries.includes(activeEntry)) return
			installing = true
			try {
				detach()
				if (!native) return
				const nativeChildren = expanded(native)
				// Stay just below the native priority 0 so explicit third-party
				// negative overrides win and can re-register at their own priority
				// regardless of mount order. Only a same-priority occupant blocks us.
				const priority = -1e-6
				if (slots.entries(key).some(entry => (entry.options?.priority ?? 0) === priority)) return
				// Register an earlier single-slot occupant so the host's own render
				// path and version notify carry Tavern's flow without mutating the
				// native registration. On hosts that expose live entries, share the
				// native child declarations with the wrapper so the renderer still
				// binds renderSlot (conversation.chat.node); registering the same
				// children again would be rejected as a duplicate declaration.
				const registration = { name: key, priority, registrant: 'dsh-tavern' }
				for (const field of ['inject', 'store', 'locale']) {
					const value = native[field] !== undefined ? native[field] : native.options?.[field]
					if (value !== undefined) registration[field] = value
				}
				const TavernHostChatFlow = function (props) {
					return renderFlow(props, () => React.createElement(native.component, props))
				}
				let registeredDispose
				try {
					registeredDispose = slots.register(registration, TavernHostChatFlow)
				} catch (error) {
					// A concurrent registration may win the priority between the
					// check and register; leave it in place and retry on slot changes.
					if (/already has (?:a|an) (?:registration|entry)/i.test(String(error?.message || ''))) return
					throw error
				}
				const wrapper = slots.entries(key).find(entry => entry !== native && entry.component === TavernHostChatFlow)
				let released = false
				if (wrapper && nativeChildren !== undefined) {
					try {
						Object.defineProperty(wrapper, 'children', {
							configurable: true,
							enumerable: true,
							get() {
								if (released) return undefined
								const entries = slots.entries(key)
								return entries.includes(wrapper) && entries.includes(native) ? nativeChildren : undefined
							}
						})
					} catch {}
				}
				dispose = () => {
					// The getter stops returning children as soon as the wrapper
					// leaves the slot, so host disposal cannot release the native
					// child declarations even when registration effects run first.
					released = true
					registeredDispose()
				}
				activeEntry = wrapper || native
				activeNative = native
			} finally { installing = false }
		}
		const unsubscribe = typeof slots.subscribe === 'function' ? slots.subscribe(key, install) : () => {}
		function stop() {
			if (stopped) return
			stopped = true
			try { unsubscribe() } finally { detach() }
		}
		try { install() } catch (error) { stop(); throw error }
		return stop
	})
}
