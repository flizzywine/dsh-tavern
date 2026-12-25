// Export / import of `.dshtransfer` bundles. The page lists every part the server can offer,
// lets the player pick items, packs one ZIP, and reads another back with a conflict preview.
// P0 covers text-like data (cards, world books, presets, prompts, profiles, regex, settings);
// parts the server marks unsupported are listed but disabled.
function createTransferFeatureModule() {
	const h = React.createElement

	function fmtBytes(value) {
		const bytes = Math.max(0, Number(value) || 0)
		if (bytes < 1024) return bytes + " B"
		if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0) + " KB"
		if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(bytes < 100 * 1024 * 1024 ? 1 : 0) + " MB"
		return (bytes / (1024 * 1024 * 1024)).toFixed(2) + " GB"
	}

	function fmtTime(value) {
		const time = Number(value) || 0
		if (!time) return ""
		const date = new Date(time)
		const pad = number => String(number).padStart(2, "0")
		return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate()) + " " + pad(date.getHours()) + ":" + pad(date.getMinutes())
	}

	// The fork's self-drawn tick (.ap-check-mark, ui-design §三.15): role=checkbox, "mixed" for a partly picked part.
	function checkBox(props) {
		const mark = props.checked === "mixed" ? h("i", { className: "ap-check-dash" })
			: props.checked ? h("svg", { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", "aria-hidden": "true" }, h("path", { d: "M3.5 8.5l3 3 6-7", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" })) : null
		return h("button", { type: "button", role: "checkbox", className: "ap-pack-check dsh-tavern-transfer-check", "aria-checked": props.checked, "aria-label": props.label, disabled: props.disabled,
			onClick: props.onToggle }, h("span", { className: "ap-check-mark", "aria-hidden": "true" }, mark))
	}

	function defaultPolicies(bundle) {
		const policies = {}
		// 对话默认只带最新进度：一局存档点动辄七八份，导一份就等于整局写七八遍。
		;(bundle && bundle.parts || []).forEach(function (part) { policies[part.kind] = part.kind === "chats" ? "latest" : "new" })
		return policies
	}

	function defaultSelection(bundle) {
		const selection = {}
		;(bundle && bundle.parts || []).forEach(function (part) {
			if (!part.importable) return
			const keys = (part.items || []).filter(function (item) { return item.usable !== false && !item.duplicate }).map(function (item) { return item.key })
			if (keys.length) selection[part.kind] = Object.fromEntries(keys.map(function (key) { return [key, true] }))
		})
		return selection
	}

	function planTotals(bundle, policies, selection) {
		const totals = { added: 0, overwritten: 0, merged: 0, skipped: 0, conflicts: 0, overwriteConflicts: 0, applyCount: 0 }
		;(bundle && bundle.parts || []).forEach(function (part) {
			const items = part.items || []
			const chosen = part.importable ? items.filter(function (item) { return selection && selection[part.kind] && selection[part.kind][item.key] }) : []
			totals.skipped += items.length - chosen.length
			if (!part.importable) return
			if ((policies && policies[part.kind]) === "skip") { totals.skipped += chosen.length; return }
			const usable = chosen.filter(function (item) { return item.usable !== false })
			totals.applyCount += usable.length
			totals.skipped += chosen.length - usable.length
			if (part.kind === "plugin-data") {
				totals.overwritten += usable.length
				totals.overwriteConflicts += usable.filter(function (item) { return item.conflict }).length
			} else if (part.kind === "settings") {
				totals.merged += usable.length
			} else {
				totals.added += usable.length
				totals.conflicts += usable.filter(function (item) { return item.conflict }).length
			}
		})
		return totals
	}

	function selectionPayload(selection, bundle) {
		const payload = {}
		;(bundle && bundle.parts || []).forEach(function (part) {
			if (!part || !part.importable) return
			const group = selection && selection[part.kind]
			payload[part.kind] = Object.keys(group || {}).filter(function (key) { return group[key] === true })
		})
		Object.entries(selection || {}).forEach(function (entry) {
			if (Object.prototype.hasOwnProperty.call(payload, entry[0])) return
			payload[entry[0]] = Object.keys(entry[1] || {}).filter(function (key) { return entry[1][key] === true })
		})
		return payload
	}

	function pruneExportSelection(current, nextParts) {
		if (!current || typeof current !== "object") return current
		const validByKind = {}
		;(nextParts || []).forEach(function (part) {
			if (!part || !part.supported) return
			validByKind[part.kind] = new Set((part.items || []).map(function (item) { return item.key }))
		})
		let changed = false
		const next = {}
		Object.entries(current).forEach(function (entry) {
			const kind = entry[0], group = entry[1], valid = validByKind[kind]
			if (!valid || !group || typeof group !== "object") { changed = true; return }
			const kept = {}
			let groupChanged = false
			Object.keys(group).forEach(function (key) {
				if (group[key] === true && valid.has(key)) kept[key] = true
				else groupChanged = true
			})
			if (groupChanged) changed = true
			if (Object.keys(kept).length) next[kind] = kept
			else changed = true
		})
		return changed ? next : current
	}

	function makeProgressId(prefix) {
		if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return prefix + "-" + crypto.randomUUID()
		return prefix + "-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10)
	}

	function uploadImportBundle(file, onUploadProgress) {
		const isJsdom = typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent || "")
		if (typeof XMLHttpRequest === "function" && !isJsdom) {
			return new Promise(function (resolve, reject) {
				const xhr = new XMLHttpRequest()
				xhr.open("POST", "/api/dsh-tavern/card-upload")
				xhr.setRequestHeader("Content-Type", "application/octet-stream")
				if (xhr.upload && typeof onUploadProgress === "function") {
					xhr.upload.onprogress = function (event) {
						if (event && event.lengthComputable && event.total > 0) {
							onUploadProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)))
						}
					}
				}
				xhr.onload = function () {
					let reply = null
					try { reply = JSON.parse(xhr.responseText || "null") } catch (_error) { /* the route answers JSON */ }
					if (!reply || !reply.ok) {
						reject(new Error((reply && reply.error) || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4de32a66", { p0: xhr.status }) : ("上传失败（HTTP " + xhr.status + "）"))))
						return
					}
					resolve(reply)
				}
				xhr.onerror = function () { reject(new Error((globalThis.__dshTavernT?.("transfer.5b5cb69f") ?? "上传失败，请检查网络连接"))) }
				xhr.send(file)
			})
		}
		return fetch("/api/dsh-tavern/card-upload", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file }).then(async function (response) {
			let reply = null
			try { reply = await response.json() } catch (_error) { /* the route answers JSON */ }
			if (!reply || !reply.ok) throw new Error((reply && reply.error) || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.4de32a66", { p0: response.status }) : ("上传失败（HTTP " + response.status + "）")))
			return reply
		})
	}

	function renderInlineSpinner() {
		return typeof Spinner === "function" ? h(Spinner, { delay: 0 }) : null
	}

	function renderProgressBox(options) {
		const pct = typeof options.percent === "number" && Number.isFinite(options.percent)
			? Math.max(0, Math.min(100, Math.round(options.percent)))
			: null
		const showMeter = options.showMeter !== false
		return h("div", {
			className: "dsh-tavern-transfer-progress" + (options.className ? " " + options.className : ""),
			role: "status",
			"aria-live": "polite"
		},
			h("div", { className: "dsh-tavern-transfer-progress-head" },
				h("strong", null, options.spinning !== false ? renderInlineSpinner() : null, options.title),
				pct !== null ? h("span", { className: "dsh-tavern-transfer-progress-pct" }, pct + "%") : null
			),
			showMeter ? h("div", {
				className: "dsh-tavern-transfer-meter" + (pct === null ? " is-indeterminate" : ""),
				role: "progressbar",
				"aria-label": options.meterLabel || options.title,
				"aria-valuemin": 0,
				"aria-valuemax": 100,
				"aria-valuenow": pct !== null ? pct : undefined
			},
				h("div", {
					className: "dsh-tavern-transfer-meter-fill",
					style: pct !== null ? { width: pct + "%" } : undefined
				})
			) : null,
			options.detail ? h("span", { className: "dsh-tavern-transfer-progress-sub" }, options.detail) : null,
			options.action || null
		)
	}

	// Tab metadata can be persisted. Keep the File in memory and consume it once.
	let pendingImport = null
	async function openImport(ctx, sessionId, file) {
		const importId = makeProgressId("import")
		pendingImport = { importId, file }
		const opened = await openTavernSidebarTab(ctx, { type: "dsh-tavern:transfer", meta: { importId } }, { sessionId })
		if (!opened && pendingImport?.importId === importId) pendingImport = null
		return opened
	}

	function TavernTransferPanel(props) {
		const sessionId = props.scope && props.scope.sessionId
		const [mode, setMode] = React.useState("export")
		const [catalog, setCatalog] = React.useState(null)
		const [loadingCatalog, setLoadingCatalog] = React.useState(true)
		const [selected, setSelected] = React.useState({})
		const [openParts, setOpenParts] = React.useState({})
		const [busy, setBusy] = React.useState(false)
		const [exportState, setExportState] = React.useState(null)
		const [exported, setExported] = React.useState(null)
		const [includeImages, setIncludeImages] = React.useState(false)
		const [importing, setImporting] = React.useState(null)
		const [openImport, setOpenImport] = React.useState({})
		const [error, setError] = usePersistentError((globalThis.__dshTavernT?.("transfer.408b2790") ?? "导出与导入"))
		const [applyProgress, setApplyProgress] = React.useState(null)
		const fileInput = React.useRef(null)
		const bodyRef = React.useRef(null)
		// 服务端一次导入要写几万个文件，手机端等不到回包就再点一次是常态：这里同步挡住第二次提交，
		// 不至于按下两次就导入两遍（服务端也认同一个 token 只跑一次）。
		const applyingRef = React.useRef(false)
		const exportingRef = React.useRef(false)
		const savingExportRef = React.useRef(false)
		const [savingExport, setSavingExport] = React.useState(false)
		// 最后生成的包，供「重新下载」复用。服务端在 token 有效期内允许多次下载，所以
		// 第一次没弹出保存界面（内嵌 WebView 常见）时，用户可以直接再点一次。
		const exportRef = React.useRef(null)
		const catalogPendingRef = React.useRef(null)

		const refresh = React.useCallback(function () {
			if (catalogPendingRef.current) return catalogPendingRef.current
			setLoadingCatalog(true)
			const pending = rpc("getTransferCatalog", {}, sessionId).then(function (value) {
				const nextCatalog = value && value.parts ? value : { parts: [], groups: [] }
				setCatalog(nextCatalog)
				setSelected(function (current) { return pruneExportSelection(current, nextCatalog.parts) })
				return value
			}, function (err) {
				setError(String(err && err.message || err))
				return null
			}).finally(function () {
				if (catalogPendingRef.current === pending) catalogPendingRef.current = null
				setLoadingCatalog(false)
			})
			catalogPendingRef.current = pending
			return pending
		}, [sessionId, setError])

		useVisibleDataRefresh(props.visible, function (event) { return tavernDataChangeAffects(event, ["cards", "worldbooks", "presets", "sessions"], "transfer") }, refresh, sessionId)
		React.useEffect(function () { void refresh() }, [refresh])

		const parts = catalog ? catalog.parts || [] : []
		const groups = catalog && Array.isArray(catalog.groups) && catalog.groups.length ? catalog.groups : [
			{ id: "lore", title: (globalThis.__dshTavernT?.("transfer.3a01da51") ?? "角色与设定") }, { id: "style", title: (globalThis.__dshTavernT?.("transfer.df818fac") ?? "写法与偏好") }
		]

		function partSelected(part) { return selected[part.kind] || {} }
		function isSelected(part, item) { return partSelected(part)[item.key] === true }
		function chosenItems(part) { return (part.items || []).filter(function (item) { return isSelected(part, item) }) }
		function partBytes(part) { return chosenItems(part).reduce(function (sum, item) { return sum + (Number(item.bytes) || 0) }, 0) }
		function totalBytes(part) { return (part.items || []).reduce(function (sum, item) { return sum + (Number(item.bytes) || 0) }, 0) }

		function toggleItem(part, item, next) {
			if (busy) return
			setSelected(function (current) {
				const group = Object.assign({}, current[part.kind] || {})
				if (next) group[item.key] = true
				else delete group[item.key]
				const all = Object.assign({}, current)
				if (Object.keys(group).length) all[part.kind] = group
				else delete all[part.kind]
				return all
			})
			setExported(null)
		}

		function togglePart(part) {
			if (busy) return
			const all = part.items.length > 0 && chosenItems(part).length === part.items.length
			setSelected(function (current) {
				const copy = Object.assign({}, current)
				if (all) delete copy[part.kind]
				else copy[part.kind] = Object.fromEntries(part.items.map(function (item) { return [item.key, true] }))
				return copy
			})
			setExported(null)
		}

		function quickSelect(scope) {
			if (busy) return
			const kinds = scope === "all" ? parts.filter(function (part) { return part.supported && part.items.length }).map(function (part) { return part.kind })
				: ["cards", "worldbooks", "presets", "prompts", "profile", "regex"]
			const next = {}
			parts.forEach(function (part) {
				if (!part.supported || !part.items.length) return
				if (kinds.indexOf(part.kind) === -1) return
				next[part.kind] = Object.fromEntries(part.items.map(function (item) { return [item.key, true] }))
			})
			setSelected(next)
			setExported(null)
		}

		const selection = React.useMemo(function () {
			const payload = {}
			parts.forEach(function (part) {
				if (!part.supported) return
				const keys = chosenItems(part).map(function (item) { return item.key })
				if (keys.length) payload[part.kind] = keys
			})
			return payload
		}, [selected, parts])

		const chatsSelected = React.useMemo(function () {
			const part = parts.find(function (row) { return row.kind === "chats" })
			return Boolean(part && chosenItems(part).length)
		}, [selected, parts])

		const stats = React.useMemo(function () {
			let count = 0, bytes = 0, kinds = 0
			parts.forEach(function (part) {
				const chosen = chosenItems(part)
				if (!chosen.length) return
				kinds += 1
				count += chosen.length
				bytes += chosen.reduce(function (sum, item) { return sum + (Number(item.bytes) || 0) }, 0)
			})
			return { count, bytes, kinds }
		}, [selected, parts])

		// 触发一次保存。存在原生 APK 桥接（DshNativeDownload）时走原生桥接流式写入下载目录，
		// 避免大包（>16 MiB）走 <a href="/api/..."> 被宿主或 WebView 误拦截；普通浏览器则维持原链接下载。
		function saveExport(payload) {
			if (!payload) { setError((globalThis.__dshTavernT?.("transfer.91d477bd") ?? "这个包已经失效，请重新导出")); return }
			if (payload.url) {
				if (savingExportRef.current) return
				const filename = payload.filename || (globalThis.__dshTavernT?.("transfer.c89129fa") ?? "DSH酒馆备份.dshtransfer")
				if (typeof downloadTavernUrl === "function") {
					const pending = downloadTavernUrl(payload.url, filename, {
						onError: function (err) { setError(String(err && err.message || err)) }
					})
					if (pending && typeof pending.finally === "function") {
						savingExportRef.current = true
						setSavingExport(true)
						pending.finally(function () {
							savingExportRef.current = false
							setSavingExport(false)
						})
					}
					return
				}
				const link = document.createElement("a")
				link.href = payload.url
				link.download = filename
				link.rel = "noopener"
				document.body.appendChild(link)
				link.click()
				link.remove()
				return
			}
			if (payload.base64) {
				const bytes = Uint8Array.from(atob(payload.base64), function (value) { return value.charCodeAt(0) })
				downloadTavernBlob(new Blob([bytes], { type: "application/zip" }), payload.filename)
			}
		}

		function submitExport() {
			if (exportingRef.current || busy) return
			if (!stats.count) { setError((globalThis.__dshTavernT?.("transfer.81b2dc97") ?? "先选至少一个板块")); return }
			exportingRef.current = true
			const exportId = makeProgressId("export")
			const startedAt = Date.now()
			setError("")
			setExported(null)
			setBusy(true)
			setExportState({ id: exportId, startedAt, total: stats.count, now: startedAt, progress: null })
			rpc("createTransferExport", { selection, includeImages, exportId }, sessionId).then(function (result) {
				const payload = result.downloadUrl
					? { url: result.downloadUrl, filename: result.filename }
					: { base64: result.base64, filename: result.filename }
				exportRef.current = payload
				saveExport(payload)
				setExported({ name: result.filename, bytes: result.bytes, totals: result.totals, parts: result.parts })
				window.setTimeout(function () { if (bodyRef.current) bodyRef.current.scrollTop = bodyRef.current.scrollHeight }, 30)
			}).catch(function (err) { setError(String(err && err.message || err)) }).finally(function () {
				exportingRef.current = false
				setExportState(null)
				setBusy(false)
			})
		}

		// 导出过程中轮询服务端进度：收集到哪个板块、第几项、正在压缩打包，都实时展示给用户。
		const activeExportId = exportState ? exportState.id : ""
		React.useEffect(function () {
			if (!activeExportId) return undefined
			let stopped = false
			function tick() {
				rpc("getTransferExportProgress", { exportId: activeExportId }, sessionId).then(function (value) {
					if (stopped) return
					setExportState(function (current) {
						if (!current || current.id !== activeExportId) return current
						return Object.assign({}, current, {
							now: Date.now(),
							progress: value && value.running ? value : current.progress
						})
					})
				}, function () {
					if (stopped) return
					setExportState(function (current) {
						if (!current || current.id !== activeExportId) return current
						return Object.assign({}, current, { now: Date.now() })
					})
				})
			}
			tick()
			const timer = window.setInterval(tick, 400)
			return function () { stopped = true; window.clearInterval(timer) }
		}, [activeExportId, sessionId])

		function buildExportProgressInfo() {
			if (!exportState) return null
			const row = exportState.progress
			const elapsedMs = (row && Number(row.elapsedMs) > 0)
				? Number(row.elapsedMs)
				: Math.max(0, (exportState.now || Date.now()) - exportState.startedAt)
			const seconds = Math.max(1, Math.round(elapsedMs / 1000))
			const total = (row && Number(row.total) > 0) ? Number(row.total) : (Number(exportState.total) || 0)
			const items = row ? Math.min(Number(row.items) || 0, total || Number(row.items) || 0) : 0
			if (row && row.stage === "pack") {
				return {
					title: (globalThis.__dshTavernT?.("transfer.e1a52a81") ?? "正在打包压缩导出包…"),
					detail: (total > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.3c2d8615", { p0: total }) : ("已收集全部 " + total + " 项 · ")) : "") + (globalThis.__dshTavernT?.("transfer.11ab4c52") ?? "已用 ") + seconds + (globalThis.__dshTavernT?.("common.d9ad5055") ?? " 秒"),
					summary: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.2af4c913", { p0: seconds }) : ("正在打包压缩，已 " + seconds + " 秒")),
					percent: 95
				}
			}
			if (row && row.stage === "save") {
				return {
					title: (globalThis.__dshTavernT?.("transfer.508be27e") ?? "正在生成下载文件…"),
					detail: (total > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.2ae15015", { p0: total }) : ("共 " + total + " 项 · ")) : "") + (globalThis.__dshTavernT?.("transfer.11ab4c52") ?? "已用 ") + seconds + (globalThis.__dshTavernT?.("common.d9ad5055") ?? " 秒"),
					summary: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.2c7c6e98", { p0: seconds }) : ("正在生成下载文件，已 " + seconds + " 秒")),
					percent: 98
				}
			}
			if (row && row.label) {
				const countText = total > 0 ? " (" + items + "/" + total + ")" : ""
				const percent = total > 0 ? Math.min(92, Math.max(5, Math.round((items / total) * 90))) : null
				return {
					title: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.f8a544f5", { p0: row.label, p1: countText }) : ("正在导出 · " + row.label + countText)),
					detail: (row.itemTitle ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.3e1b9691", { p0: row.itemTitle }) : ("当前：" + row.itemTitle + " · ")) : "") + (globalThis.__dshTavernT?.("transfer.11ab4c52") ?? "已用 ") + seconds + (globalThis.__dshTavernT?.("common.d9ad5055") ?? " 秒"),
					summary: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.136540f3", { p0: row.label, p1: total > 0 ? " " + items + "/" + total : "", p2: seconds }) : ("正在导出 · " + row.label + (total > 0 ? " " + items + "/" + total : "") + "，已 " + seconds + " 秒")),
					percent
				}
			}
			return {
				title: (globalThis.__dshTavernT?.("transfer.91783c47") ?? "正在准备导出…"),
				detail: (total > 0 ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.3456b634", { p0: total }) : ("共选 " + total + " 项 · ")) : "") + (globalThis.__dshTavernT?.("transfer.11ab4c52") ?? "已用 ") + seconds + (globalThis.__dshTavernT?.("common.d9ad5055") ?? " 秒"),
				summary: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.296961c9", { p0: seconds }) : ("正在准备导出，已 " + seconds + " 秒")),
				percent: total > 0 ? 4 : null
			}
		}

		const importId = props.tab?.meta?.importId
		React.useEffect(function () {
			if (!importId || pendingImport?.importId !== importId || busy || props.visible === false) return
			const { file } = pendingImport
			pendingImport = null
			setMode("import")
			void readImportFile(file)
		}, [importId, busy, props.visible])

		function pickImportFile(event) {
			const file = event.target.files && event.target.files[0]
			event.target.value = ""
			if (file) void readImportFile(file)
		}

		async function readImportFile(file) {
			setError("")
			setExported(null)
			setImporting({ stage: "reading", readPhase: "uploading", uploadPercent: null, fileName: file.name })
			setBusy(true)
			try {
				const reply = await uploadImportBundle(file, function (pct) {
					setImporting(function (current) {
						if (!current || current.stage !== "reading") return current
						return Object.assign({}, current, { readPhase: "uploading", uploadPercent: pct })
					})
				})
				setImporting(function (current) {
					if (!current || current.stage !== "reading") return current
					return Object.assign({}, current, { readPhase: "parsing", uploadPercent: 100 })
				})
				const result = await rpc("previewTransferBundle", { uploadId: reply.uploadId }, sessionId)
				setImporting({ stage: "preview", fileName: file.name, token: result.token, bundle: result.bundle, policies: defaultPolicies(result.bundle), selection: defaultSelection(result.bundle) })
				setOpenImport({})
				window.setTimeout(function () { if (bodyRef.current) bodyRef.current.scrollTop = 0 }, 30)
			} catch (err) {
				setImporting(null)
				setError(String(err && err.message || err))
			} finally {
				setBusy(false)
			}
		}

		function setPolicy(kind, value) {
			setImporting(function (current) {
				if (!current || !current.bundle) return current
				return Object.assign({}, current, { policies: Object.assign({}, current.policies, { [kind]: value }) })
			})
		}

		function applyImport() {
			if (!importing || !importing.token || applyingRef.current) return
			applyingRef.current = true
			setError("")
			setBusy(true)
			setApplyProgress(null)
			setImporting(function (current) { return Object.assign({}, current, { stage: "applying" }) })
			const payload = { token: importing.token, policies: importing.policies, selection: selectionPayload(importing.selection, importing.bundle) }
			// 手机端断网、网关超时都会让这一次 POST 白跑；服务端同一个 token 只跑一趟，重发是安全的，
			// 所以这里自己补一次，不必等用户手再点一遍。
			const attempt = function (left) {
				return rpc("applyTransferBundle", payload, sessionId).catch(function (err) {
					const transient = !err || !err.status || err.retryable === true
					if (left <= 0 || !transient) throw err
					return new Promise(function (resolve) { window.setTimeout(resolve, 1500) }).then(function () { return attempt(left - 1) })
				})
			}
			attempt(1).then(function (result) {
				setImporting(function (current) {
					return Object.assign({}, current, {
						stage: "done",
						result,
						undoToken: result && result.undoToken ? result.undoToken : ""
					})
				})
				notifyTavernDataChanged(["cards", "worldbooks", "presets", "sessions", "plugins"], "transfer")
				void refresh()
			}, function (err) {
				setImporting(function (current) { return Object.assign({}, current, { stage: "preview" }) })
				setError(String(err && err.message || err))
			}).finally(function () { applyingRef.current = false; setBusy(false) })
		}

		// 导入过程中每秒取一次进度：慢在哪个板块、走到第几项，看得见就不会被当成卡死。
		const applyToken = importing && importing.stage === "applying" ? importing.token : ""
		React.useEffect(function () {
			if (!applyToken) return undefined
			let stopped = false
			function tick() {
				rpc("getTransferImportProgress", { token: applyToken }, sessionId).then(function (value) {
					if (!stopped && value) setApplyProgress(value)
				}, function () { /* 取不到进度不影响导入本身 */ })
			}
			tick()
			const timer = window.setInterval(tick, 1000)
			return function () { stopped = true; window.clearInterval(timer) }
		}, [applyToken, sessionId])

		function applyProgressText() {
			const row = applyProgress
			const seconds = Math.max(1, Math.round(((row && row.elapsedMs) || 0) / 1000))
			const part = row && row.label ? " · " + row.label : ""
			const count = row && row.total ? " " + Math.min(row.items || 0, row.total) + "/" + row.total : ""
			return (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.877c8d72", { p0: part, p1: count, p2: seconds }) : ("正在导入" + part + count + "，已 " + seconds + " 秒"))
		}

		function renderItem(part, item) {
			return h("label", { className: "dsh-tavern-transfer-item", key: part.kind + ":" + item.key },
				checkBox({ checked: isSelected(part, item), disabled: busy, label: item.title, onToggle: function () { toggleItem(part, item, !isSelected(part, item)) } }),
				h("span", { className: "dsh-tavern-transfer-item-name" }, item.title),
				item.meta ? h("span", { className: "dsh-tavern-transfer-item-note" }, item.meta) : null,
				h("span", { className: "dsh-tavern-transfer-item-size" }, Number(item.bytes) > 0 ? fmtBytes(item.bytes) : (globalThis.__dshTavernT?.("transfer.7071dc0b") ?? "导出时生成"))
			)
		}

		function renderPart(part) {
			const chosen = chosenItems(part)
			const all = part.items.length > 0 && chosen.length === part.items.length
			const partial = chosen.length > 0 && !all
			const open = openParts[part.kind] === true
			const disabled = busy || !part.supported || part.items.length === 0
			const total = totalBytes(part)
			const sizeText = total > 0 ? fmtBytes(total) : (globalThis.__dshTavernT?.("transfer.cfb3b01b") ?? "按需生成")
			const size = chosen.length ? (partBytes(part) > 0 ? fmtBytes(partBytes(part)) + (all ? "" : " / " + sizeText) : sizeText) : (part.items.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.db0e24d5", { p0: sizeText }) : ("共 " + sizeText)) : "—")
			return h("article", { className: "dsh-tavern-transfer-part" + ((!part.supported || part.items.length === 0) ? " is-empty" : ""), key: part.kind },
				h("div", { className: "dsh-tavern-transfer-part-head" },
					checkBox({ checked: partial ? "mixed" : all, disabled, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.9dd3657c", { p0: part.label }) : ("选择" + part.label)), onToggle: function () { togglePart(part) } }),
					h("div", { className: "dsh-tavern-transfer-part-main" },
						h("div", { className: "dsh-tavern-transfer-part-name" },
							h("strong", null, part.label),
							part.privacy ? h("span", { className: "dsh-tavern-transfer-tag" }, part.privacy) : null,
							part.supported ? null : h("span", { className: "dsh-tavern-transfer-tag is-muted" }, (globalThis.__dshTavernT?.("transfer.8f417ddb") ?? "下一版"))
						),
						h("p", { className: "dsh-tavern-transfer-note" }, part.note || "")
					),
					h("div", { className: "dsh-tavern-transfer-part-side" },
						h("span", { className: "dsh-tavern-transfer-count" }, part.items.length ? part.items.length + " " + (part.unit || (globalThis.__dshTavernT?.("transfer.64728a77") ?? "项")) : (globalThis.__dshTavernT?.("transfer.7204e6fa") ?? "本机没有")),
						h("span", { className: "dsh-tavern-transfer-size" }, size),
						part.items.length ? h("button", {
							type: "button", className: "dsh-tavern-transfer-expand",
							"aria-label": (open ? (globalThis.__dshTavernT?.("common.5d581564") ?? "收起") : (globalThis.__dshTavernT?.("common.b0e24833") ?? "展开")) + part.label,
							onClick: function () { setOpenParts(function (current) { const next = Object.assign({}, current); if (next[part.kind]) delete next[part.kind]; else next[part.kind] = true; return next }) }
						}, h("svg", { width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, h("path", { d: "M4 6l4 4 4-4" }))) : null
					)
				),
				part.items.length && open ? h("div", { className: "dsh-tavern-transfer-items" }, part.items.map(function (item) { return renderItem(part, item) })) : null
			)
		}

		function renderExport() {
			if (!catalog && loadingCatalog) {
				return h("div", { className: "dsh-tavern-transfer-body", ref: bodyRef },
					renderProgressBox({
						title: (globalThis.__dshTavernT?.("transfer.29d5d004") ?? "正在加载可迁移的数据…"),
						detail: (globalThis.__dshTavernT?.("transfer.0b6293c8") ?? "正在读取本机人物卡、世界书、预设与对话记录"),
						meterLabel: (globalThis.__dshTavernT?.("transfer.6e847bcd") ?? "正在加载数据")
					})
				)
			}
			if (!catalog) {
				return h("div", { className: "dsh-tavern-transfer-body", ref: bodyRef },
					renderProgressBox({
						title: (globalThis.__dshTavernT?.("transfer.e6da6485") ?? "未能获取本机可迁移数据"),
						detail: (globalThis.__dshTavernT?.("transfer.5bdcffc3") ?? "请检查上方错误提示，或点击下方按钮重新加载"),
						spinning: false,
						showMeter: false,
						action: h("div", null, h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || loadingCatalog, onClick: function () { void refresh() } }, (globalThis.__dshTavernT?.("common.5982c44c") ?? "重新加载")))
					})
				)
			}
			const byGroup = {}
			parts.forEach(function (part) { (byGroup[part.group] = byGroup[part.group] || []).push(part) })
			const renderedGroups = groups.map(function (group) {
				const list = byGroup[group.id] || []
				if (!list.length) return null
				return h("section", { className: "dsh-tavern-transfer-group", key: group.id },
					h("div", { className: "dsh-tavern-transfer-group-title" }, group.title),
					list.map(renderPart)
				)
			}).filter(Boolean)
			return h("div", { className: "dsh-tavern-transfer-body", ref: bodyRef },
				h("div", { className: "dsh-tavern-transfer-quick" },
					h("span", { className: "dsh-tavern-transfer-quick-label" }, (globalThis.__dshTavernT?.("transfer.c49358fe") ?? "快速选择")),
					h("button", { type: "button", className: "dsh-tavern-transfer-chip", disabled: busy || loadingCatalog, onClick: function () { quickSelect("all") } }, (globalThis.__dshTavernT?.("common.778fc8f9") ?? "全部")),
					h("button", { type: "button", className: "dsh-tavern-transfer-chip", disabled: busy || loadingCatalog, onClick: function () { quickSelect("domains") } }, (globalThis.__dshTavernT?.("transfer.5958b628") ?? "设定与写法")),
					h("button", { type: "button", className: "dsh-tavern-transfer-chip", disabled: busy || loadingCatalog, onClick: function () { setSelected({}); setExported(null) } }, (globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空"))
				),
				renderedGroups.length ? renderedGroups : renderProgressBox({
					title: loadingCatalog ? (globalThis.__dshTavernT?.("transfer.29d5d004") ?? "正在加载可迁移的数据…") : (globalThis.__dshTavernT?.("transfer.1190ee84") ?? "暂无可导出的板块数据"),
					detail: loadingCatalog ? (globalThis.__dshTavernT?.("transfer.0b6293c8") ?? "正在读取本机人物卡、世界书、预设与对话记录") : (globalThis.__dshTavernT?.("transfer.298ed9f5") ?? "本机尚未发现可迁移的数据板块"),
					spinning: loadingCatalog,
					showMeter: loadingCatalog
				}),
				exported ? h("div", { className: "dsh-tavern-transfer-exported" },
					h("div", { className: "dsh-tavern-transfer-file" },
						h("span", { className: "dsh-tavern-transfer-file-icon" }, "DSHT"),
						h("div", null,
							h("div", { className: "dsh-tavern-transfer-file-name" }, exported.name),
							h("div", { className: "dsh-tavern-transfer-file-sub" }, fmtBytes(exported.bytes) + " · " + (exported.totals ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bdf9c08e", { p0: exported.totals.items }) : (exported.totals.items + " 项")) : ""))
						)
					),
					// 大包在普通浏览器里用真链接：内嵌窗口不支持下载时，长按还能「复制链接地址」丢给系统浏览器；
					// 存在原生 APK 下载桥接（DshNativeDownload）时改用按钮直接走原生桥接，避免 <a href="/api/..."> 被误拦截。
					exportRef.current && exportRef.current.url && !(typeof hasNativeTavernDownload === "function" && hasNativeTavernDownload())
						? h("a", {
							className: "dsh-tavern-btn primary dsh-tavern-transfer-save",
							href: exportRef.current.url,
							download: exportRef.current.filename,
							role: "button"
						}, (globalThis.__dshTavernT?.("transfer.386610f1") ?? "保存到手机"))
						: h("button", { type: "button", className: "dsh-tavern-btn primary", disabled: busy || savingExport, onClick: function () { saveExport(exportRef.current) } }, (globalThis.__dshTavernT?.("transfer.386610f1") ?? "保存到手机")),
					h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: submitExport }, (globalThis.__dshTavernT?.("transfer.76b77a20") ?? "再导出"))
				) : null,
				exported ? h("p", { className: "dsh-tavern-transfer-hint" },
					(globalThis.__dshTavernT?.("transfer.ac104bdc") ?? "点「保存到手机」后没有弹出保存位置，是当前窗口不支持下载：把酒馆地址复制到系统浏览器（Chrome 等）打开，在那里再导出一次，文件会进手机的「下载」。")
					+ (globalThis.__dshTavernT?.("transfer.02b2045d") ?? "包在服务端保留一小时，期间同一个「保存到手机」可以反复点。")
					+ (globalThis.__dshTavernT?.("transfer.72c98d9d") ?? "保存到手机「下载」时后缀可能被系统改成 .bin（系统按下载类型改名，内容仍是完整包），导入时直接选这个文件即可。"))
					: null
			)
		}

		function undoImport() {
			const undoToken = (importing && (importing.undoToken || (importing.result && importing.result.undoToken))) || ""
			if (busy || !undoToken) return
			setBusy(true)
			setError("")
			rpc("undoTransferImport", { token: undoToken }, sessionId).then(function (result) {
				setImporting(function (current) {
					if (!current || current.stage !== "done" || current.result !== importing.result) return current
					return Object.assign({}, current, { undo: result })
				})
				notifyTavernDataChanged(["cards", "worldbooks", "presets", "scripts", "sessions"], "transfer")
				void refresh()
			}, function (err) { setError(String(err && err.message || err)) }).finally(function () { setBusy(false) })
		}

		function toggleImportPart(part) {
			setImporting(function (current) {
				if (!current) return current
				const items = (part.items || []).filter(function (item) { return item.usable !== false })
				const selected = Object.assign({}, current.selection && current.selection[part.kind] || {})
				const all = items.length > 0 && items.every(function (item) { return selected[item.key] })
				const next = Object.assign({}, current.selection)
				if (all) delete next[part.kind]
				else next[part.kind] = Object.fromEntries(items.map(function (item) { return [item.key, true] }))
				return Object.assign({}, current, { selection: next })
			})
		}

		function toggleImportItem(part, item, checked) {
			setImporting(function (current) {
				if (!current) return current
				const next = Object.assign({}, current.selection)
				const selected = Object.assign({}, next[part.kind] || {})
				if (checked) selected[item.key] = true
				else delete selected[item.key]
				if (Object.keys(selected).length) next[part.kind] = selected
				else delete next[part.kind]
				return Object.assign({}, current, { selection: next })
			})
		}

		function downloadMigrationScript() {
			setError("")
			setBusy(true)
			rpc("exportSillyTavernMigrationScript", {}, sessionId).then(function (result) {
				if (!result || !result.text) throw new Error((globalThis.__dshTavernT?.("transfer.65c7ae50") ?? "未获取到酒馆迁移助手脚本内容"))
				downloadTavernBlob(
					new Blob([result.text], { type: "application/json;charset=utf-8" }),
					result.filename || (globalThis.__dshTavernT?.("transfer.78840f6a") ?? "酒馆助手脚本-dsh-tavern迁移助手.json")
				)
			}, function (err) {
				setError(String(err && err.message || err))
			}).finally(function () {
				setBusy(false)
			})
		}

		function renderImport() {
			const state = importing
			if (!state) {
				return h("div", { className: "dsh-tavern-transfer-body", ref: bodyRef },
					h("button", {
						type: "button", className: "dsh-tavern-transfer-drop", disabled: busy,
						onClick: function () { if (fileInput.current) fileInput.current.click() },
						onDragOver: function (event) { event.preventDefault() },
						onDrop: function (event) {
							event.preventDefault()
							const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]
							if (file) void readImportFile(file)
						}
					},
						h("svg", { width: 26, height: 26, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
							h("path", { d: "M12 16V4m0 0L7 9m5-5 5 5" }), h("path", { d: "M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" })),
						h("strong", null, (globalThis.__dshTavernT?.("transfer.dbb2c049") ?? "选择 .dshtransfer 文件")),
						h("span", null, (globalThis.__dshTavernT?.("transfer.d6d6cc50") ?? "或把导出包拖到这里；多数内容会新增副本，设置按白名单合并，同名插件数据会覆盖"))
					),
					h("p", { className: "dsh-tavern-transfer-hint" }, (globalThis.__dshTavernT?.("transfer.476c6fc7") ?? "支持导入 DSH 酒馆备份包，或由 SillyTavern「dsh-tavern迁移助手」导出的聊天记录与角色迁移包（.dshtransfer）。")),
					h("div", { className: "dsh-tavern-transfer-exported dsh-tavern-transfer-migration-helper" },
						h("div", { className: "dsh-tavern-transfer-file" },
							h("span", { className: "dsh-tavern-transfer-file-icon" }, "ST"),
							h("div", null,
								h("div", { className: "dsh-tavern-transfer-file-name" }, (globalThis.__dshTavernT?.("transfer.dd968ebc") ?? "从 SillyTavern 批量迁移聊天记录")),
								h("div", { className: "dsh-tavern-transfer-file-sub" }, (globalThis.__dshTavernT?.("transfer.8ab2d3a1") ?? "下载「dsh-tavern迁移助手」脚本（.json），导入 SillyTavern 的酒馆助手（JS-Slash-Runner）脚本库后，点「📦 DSH 迁移导出」即可批量打包角色与聊天记录为 .dshtransfer"))
							)
						),
						h("button", {
							type: "button",
							className: "dsh-tavern-btn",
							disabled: busy,
							onClick: downloadMigrationScript
						}, (globalThis.__dshTavernT?.("transfer.8fd91c63") ?? "下载酒馆迁移助手脚本"))
					)
				)
			}
			if (state.stage === "reading" || !state.bundle) {
				const isUploading = state.readPhase === "uploading" && state.uploadPercent !== 100
				return h("div", { className: "dsh-tavern-transfer-body", ref: bodyRef },
					renderProgressBox({
						title: (isUploading ? (globalThis.__dshTavernT?.("transfer.5a6fb9be") ?? "正在上传 ") : (globalThis.__dshTavernT?.("transfer.6d5f6b22") ?? "正在读取 ")) + (state.fileName || (globalThis.__dshTavernT?.("transfer.d2ed9ecd") ?? "迁移包")) + "…",
						detail: isUploading ? (globalThis.__dshTavernT?.("transfer.74174a76") ?? "正在上传包文件到本机服务") : (globalThis.__dshTavernT?.("transfer.afcbf811") ?? "正在解析并校验包内文件与本机冲突"),
						percent: isUploading && typeof state.uploadPercent === "number" ? state.uploadPercent : null,
						meterLabel: (globalThis.__dshTavernT?.("transfer.6e27a903") ?? "读取导入包进度")
					})
				)
			}
			const bundle = state.bundle || { parts: [] }
			const totals = planTotals(bundle, state.policies, state.selection)
			const undoToken = state.undoToken || (state.result && state.result.undoToken) || ""
			return h("div", { className: "dsh-tavern-transfer-body", ref: bodyRef },
				h("div", { className: "dsh-tavern-transfer-bundle" },
					h("div", { className: "dsh-tavern-transfer-bundle-name" }, bundle.name || state.fileName),
					h("div", { className: "dsh-tavern-transfer-bundle-meta" },
						h("span", null, (bundle.source && bundle.source.tavern ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.52a9afb4", { p0: bundle.source.tavern }) : ("来自 " + bundle.source.tavern + " · ")) : "") + fmtBytes(bundle.bytes)),
						bundle.createdAt ? h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.6359ac7f", { p0: fmtTime(bundle.createdAt) }) : ("导出于 " + fmtTime(bundle.createdAt)))) : null
					),
					bundle.issues && bundle.issues.length ? h("p", { className: "dsh-tavern-transfer-warn" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.a3e23500", { p0: bundle.issues.length, p1: bundle.issues[0] }) : ("有 " + bundle.issues.length + " 项损坏，已跳过：" + bundle.issues[0]))) : null
				),
				!(bundle.parts && bundle.parts.length) ? renderProgressBox({
					title: (globalThis.__dshTavernT?.("transfer.50b74cf8") ?? "该导出包内没有可导入的数据"),
					detail: (globalThis.__dshTavernT?.("transfer.24dd694f") ?? "包内未包含可识别的数据板块，可重新选择其他导出包"),
					spinning: false,
					showMeter: false
				}) : null,
				(bundle.parts || []).map(function (part) {
					const items = part.items || []
					const selected = (state.selection && state.selection[part.kind]) || {}
					const chosen = items.filter(function (item) { return selected[item.key] })
					const warnings = part.kind === "chats" && state.policies?.chats !== "skip"
						? chosen.filter(function (item) { return item.warnings?.length }) : []
					const allChecked = items.length > 0 && items.every(function (item) { return selected[item.key] })
					const someChecked = chosen.length > 0 && !allChecked
					const open = openImport[part.kind] === true
					const disabled = !part.importable || items.length === 0
					return h("article", { className: "dsh-tavern-transfer-part is-import", key: part.kind },
						h("div", { className: "dsh-tavern-transfer-part-head" },
							checkBox({ checked: someChecked ? "mixed" : allChecked, disabled: busy || disabled, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.9dd3657c", { p0: part.label }) : ("选择" + part.label)), onToggle: function () { toggleImportPart(part) } }),
							h("div", { className: "dsh-tavern-transfer-part-main" },
								h("div", { className: "dsh-tavern-transfer-part-name" },
									h("strong", null, part.label),
									part.importable ? null : h("span", { className: "dsh-tavern-transfer-tag is-muted" }, (globalThis.__dshTavernT?.("transfer.21b14bcd") ?? "不导入")),
									part.conflicts ? h("span", { className: "dsh-tavern-transfer-tag is-warn" },
										part.kind === "plugin-data" ? ((globalThis.__dshTavernT?.("transfer.17d89192") ?? "覆盖 ") + part.conflicts)
											: part.kind === "settings" ? (globalThis.__dshTavernT?.("transfer.db959dd2") ?? "合并设置")
											: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.deae6ec3", { p0: part.conflicts }) : ("同名 " + part.conflicts))
									) : null
								),
								h("p", { className: "dsh-tavern-transfer-note" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.d5df905a", { p0: chosen.length, p1: items.length, p2: part.note ? " · " + part.note : "" }) : (chosen.length + "/" + items.length + " 项已选" + (part.note ? " · " + part.note : ""))))
							),
							h("div", { className: "dsh-tavern-transfer-part-side" },
								h(InlineField, {
									kind: "menu", hideLabel: true, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.24189ea0", { p0: part.label }) : (part.label + " 的导入方式")),
									value: (state.policies && state.policies[part.kind]) || "new", disabled: busy || !part.importable,
									onCommit: function (value) { setPolicy(part.kind, value) },
									options: [{ value: "new", label: part.kind === "settings" ? (globalThis.__dshTavernT?.("transfer.db959dd2") ?? "合并设置") : part.kind === "plugin-data" ? (globalThis.__dshTavernT?.("transfer.82453db3") ?? "覆盖数据") : (globalThis.__dshTavernT?.("transfer.c9eb6c2b") ?? "新建副本") }]
										.concat(part.kind === "chats" ? [{ value: "latest", label: (globalThis.__dshTavernT?.("transfer.db4fc69a") ?? "只导最新进度（快）") }] : [], [{ value: "skip", label: (globalThis.__dshTavernT?.("transfer.31a98593") ?? "跳过") }])
								}),
								items.length ? h("button", {
									type: "button", className: "dsh-tavern-transfer-expand",
									"aria-label": (open ? (globalThis.__dshTavernT?.("common.5d581564") ?? "收起") : (globalThis.__dshTavernT?.("common.b0e24833") ?? "展开")) + part.label,
									onClick: function () { setOpenImport(function (current) { const next = Object.assign({}, current); if (next[part.kind]) delete next[part.kind]; else next[part.kind] = true; return next }) }
								}, h("svg", { width: 12, height: 12, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, h("path", { d: "M4 6l4 4 4-4" }))) : null
							)
						),
						warnings.length ? h("div", { className: "dsh-tavern-transfer-items", role: "status" },
							warnings.map(function (item) {
								return h("p", { className: "dsh-tavern-transfer-warn", key: item.key }, h("strong", null, item.title), " · ", item.warnings.join("。"))
							})
						) : null,
						open && items.length ? h("div", { className: "dsh-tavern-transfer-items is-pick" },
							items.map(function (item) {
								const bad = item.usable === false
								return h("label", { className: "dsh-tavern-transfer-item" + (bad ? " is-bad" : ""), key: part.kind + ":" + item.key },
									checkBox({ checked: selected[item.key] === true, disabled: busy || disabled || bad, label: item.title,
										onToggle: function () { toggleImportItem(part, item, selected[item.key] !== true) } }),
									h("span", { className: "dsh-tavern-transfer-item-name" }, item.title),
									item.reason ? h("span", { className: "dsh-tavern-transfer-item-note" }, item.reason) : null,
									h("span", { className: "dsh-tavern-transfer-item-size" }, fmtBytes(item.bytes))
								)
							})
						) : null
					)
				}),
				state.stage === "done" && state.result ? h("div", { className: "dsh-tavern-transfer-result" },
					h("strong", null, (globalThis.__dshTavernT?.("transfer.75c33f5c") ?? "导入完成")),
					(state.result.results || []).map(function (row) {
						const failed = (row.failed || []).length
						return h("div", { className: "dsh-tavern-transfer-result-row", key: row.kind },
							h("span", { className: "dsh-tavern-transfer-result-name" }, row.label),
							h("span", { className: "dsh-tavern-transfer-result-detail" },
								(row.added ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.9b3102c2", { p0: row.added }) : ("新增 " + row.added + " 项")) : "") +
								(row.overwritten ? (row.added ? " · " : "") + (row.kind === "plugin-data" ? (globalThis.__dshTavernT?.("transfer.17d89192") ?? "覆盖 ") : (globalThis.__dshTavernT?.("transfer.01b6995f") ?? "合并 ")) + row.overwritten + (globalThis.__dshTavernT?.("common.12de8e12") ?? " 项") : "") +
								(row.skipped ? (row.added || row.overwritten ? " · " : "") + (globalThis.__dshTavernT?.("transfer.eeff9c39") ?? "跳过 ") + row.skipped + (globalThis.__dshTavernT?.("common.12de8e12") ?? " 项") + ((row.duplicates || []).length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.61626a98", { p0: row.duplicates.length }) : ("（内容相同 " + row.duplicates.length + " 项）")) : "") : "") +
								(failed ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.78233e74", { p0: (row.added || row.overwritten || row.skipped ? " · " : "") + failed }) : ((row.added || row.overwritten || row.skipped ? " · " : "") + failed + " 项失败")) : "") +
								(!row.added && !row.overwritten && !row.skipped && !failed ? (globalThis.__dshTavernT?.("transfer.453d58ea") ?? "未处理") : "")
							)
						)
					}),
					state.result.backupPath ? h("p", { className: "dsh-tavern-transfer-hint" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.d2f05aa5", { p0: state.result.backupPath }) : ("覆盖前的设置备份在 " + state.result.backupPath))) : null,
					(state.result.results || []).some(function (row) { return (row.failed || []).length }) ? h("p", { className: "dsh-tavern-transfer-warn" },
						(state.result.results.find(function (row) { return (row.failed || []).length }).failed || []).map(function (item) { return item.title + "：" + item.error }).join("；")) : null,
					undoToken && !state.undo ? h("button", { type: "button", className: "dsh-tavern-btn danger", disabled: busy, onClick: undoImport }, (globalThis.__dshTavernT?.("transfer.3b0a07a1") ?? "撤销本次导入")) : null,
					state.undo ? h("p", { className: "dsh-tavern-transfer-hint" }, (globalThis.__dshTavernT?.("transfer.23dc37c4") ?? "已撤销 ") + (state.undo.removed || []).length + (globalThis.__dshTavernT?.("common.12de8e12") ?? " 项") +
						((state.undo.skipped || []).length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.ab379062", { p0: state.undo.skipped.length, p1: state.undo.skipped.map(function (row) { return (row.path || row.title) + "：" + row.reason }).slice(0, 3).join("；") }) : ("；跳过 " + state.undo.skipped.length + " 项（" + state.undo.skipped.map(function (row) { return (row.path || row.title) + "：" + row.reason }).slice(0, 3).join("；") + "）")) : "")) : null,
					h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy, onClick: function () { setImporting(null) } }, (globalThis.__dshTavernT?.("transfer.ef40736e") ?? "再导入一个包"))
				) : null,
				state.stage !== "done" ? h("div", { className: "dsh-tavern-transfer-bar is-inline" },
					h("div", { className: "dsh-tavern-transfer-summary" },
						totals.added > 0 || (totals.overwritten === 0 && totals.merged === 0) ? h("strong", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.9b3102c2", { p0: totals.added }) : ("新增 " + totals.added + " 项"))) : null,
						totals.overwritten > 0 ? h("strong", null, (globalThis.__dshTavernT?.("transfer.17d89192") ?? "覆盖 ") + totals.overwritten + (globalThis.__dshTavernT?.("common.12de8e12") ?? " 项")) : null,
						totals.merged > 0 ? h("strong", null, (globalThis.__dshTavernT?.("transfer.01b6995f") ?? "合并 ") + totals.merged + (globalThis.__dshTavernT?.("common.12de8e12") ?? " 项")) : null,
						h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.b2fffdb5", { p0: totals.skipped }) : ("跳过 " + totals.skipped + " 项"))),
						totals.conflicts ? h("span", { className: "is-warn" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.1f73eb9f", { p0: totals.conflicts }) : ("其中 " + totals.conflicts + " 项同名会加副本"))) : null,
						totals.overwriteConflicts ? h("span", { className: "is-warn" }, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.2dff2afd", { p0: totals.overwriteConflicts }) : ("其中 " + totals.overwriteConflicts + " 项同名插件数据会被覆盖"))) : null,
						totals.merged ? h("span", { className: "is-warn" }, (globalThis.__dshTavernT?.("transfer.dea0ad49") ?? "酒馆设置将按白名单合并（写入前备份）")) : null,
						(state.policies && state.policies.chats === "latest") ? h("span", { className: "is-warn" }, (globalThis.__dshTavernT?.("transfer.7a30c9eb") ?? "对话只带最新进度，可回退的存档点不导")) : null,
						state.stage === "applying" ? h("span", { className: "is-warn" }, applyProgressText()) : null
					),
					h("button", { type: "button", className: "dsh-tavern-btn primary", disabled: busy || totals.applyCount === 0, onClick: applyImport, title: state.stage === "applying" ? (globalThis.__dshTavernT?.("transfer.329c7b38") ?? "导入还在进行，大包可能要几分钟") : "" }, busy ? (globalThis.__dshTavernT?.("transfer.de56a0bf") ?? "导入中…") : (globalThis.__dshTavernT?.("transfer.de6433b7") ?? "确认导入"))
				) : null
			)
		}

		const modeButton = function (id, label) {
			return h("button", {
				type: "button", className: "dsh-tavern-transfer-mode" + (mode === id ? " is-on" : ""),
				"aria-pressed": mode === id,
				onClick: function () { setMode(id) }
			}, label)
		}

		const exportInfo = buildExportProgressInfo()
		const ModernTransfer = typeof tavernModernUi !== "undefined" && tavernModernUi?.workbenches?.ResourcesAndTransfer?.TransferUi
		if (ModernTransfer) return h(ModernTransfer, { model: {
			busy, loadingCatalog, catalog, groups, parts, fileInput, bodyRef, mode, setMode, error,
			importing, stats, chatsSelected, includeImages, setIncludeImages, exported, exportInfo,
			exportRef, savingExport, openParts, setOpenParts, openImport, setOpenImport,
			refresh, chosenItems, totalBytes, partBytes, isSelected, togglePart, toggleItem,
			quickSelect, setSelected, setExported, fmtBytes, fmtTime, saveExport, submitExport,
			pickImportFile, readImportFile, downloadMigrationScript, planTotals, setPolicy,
			toggleImportPart, toggleImportItem, undoImport, setImporting, applyProgressText, applyImport,
			hasNativeDownload: function () { return typeof hasNativeTavernDownload === "function" && hasNativeTavernDownload() }
		} })

		return h("div", { className: "dsh-tavern-transfer" },
			h("div", { className: "dsh-tavern-status-head dsh-tavern-transfer-head" },
				h("div", null,
					h("div", { className: "dsh-tavern-status-title" }, (globalThis.__dshTavernT?.("transfer.408b2790") ?? "导出与导入")),
					h("div", { className: "dsh-tavern-question-sub" }, (globalThis.__dshTavernT?.("transfer.9e372366") ?? "把选中的板块打成一个 .dshtransfer，换台机器再整包读回来"))
				),
				h("button", { type: "button", className: "dsh-tavern-btn", disabled: busy || loadingCatalog, onClick: function () { void refresh() } }, loadingCatalog ? (globalThis.__dshTavernT?.("common.300ee3de") ?? "加载中…") : (globalThis.__dshTavernT?.("common.38108eaa") ?? "刷新"))
			),
			h("div", { className: "dsh-tavern-transfer-modes" }, modeButton("export", (globalThis.__dshTavernT?.("common.18889679") ?? "导出")), modeButton("import", (globalThis.__dshTavernT?.("common.60e2bcad") ?? "导入"))),
			error ? h("div", { className: "dsh-tavern-transfer-error" }, error) : null,
			h("input", { ref: fileInput, type: "file", accept: ".dshtransfer,.zip,.bin,application/octet-stream", style: { display: "none" }, onChange: pickImportFile }),
			mode === "export" ? renderExport() : renderImport(),
			mode === "export" && exportInfo ? renderProgressBox({
				className: "is-export-bar",
				title: exportInfo.title,
				detail: exportInfo.detail,
				percent: exportInfo.percent,
				meterLabel: (globalThis.__dshTavernT?.("transfer.1baef607") ?? "导出进度")
			}) : null,
			mode === "export" ? h("div", { className: "dsh-tavern-transfer-bar" },
				h("div", { className: "dsh-tavern-transfer-summary" },
					h("strong", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.5edd705b", { p0: stats.kinds }) : (stats.kinds + " 个板块"))),
					h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.bdf9c08e", { p0: stats.count }) : (stats.count + " 项"))),
					h("span", null, (globalThis.__dshTavernT ? globalThis.__dshTavernT("transfer.e5c0719e", { p0: fmtBytes(stats.bytes) }) : ("约 " + fmtBytes(stats.bytes)))),
					chatsSelected ? h("span", { className: "is-warn" }, (globalThis.__dshTavernT?.("transfer.1d5238e0") ?? "对话按实际大小打包")) : null,
					stats.bytes > 1024 ** 3 ? h("span", { className: "is-warn" }, (globalThis.__dshTavernT?.("transfer.9d03f1ae") ?? "所选内容超过 1 GiB，压缩后可能需要分批导出")) : null,
					exportInfo ? h("span", { className: "is-warn" }, exportInfo.summary) : null
				),
				h("span", { className: "dsh-tavern-transfer-switch" + (chatsSelected ? "" : " is-off") },
					h(Switch, { label: (globalThis.__dshTavernT?.("transfer.4ad41a13") ?? "含对话配图"), checked: includeImages, disabled: busy || !chatsSelected, onChange: setIncludeImages }),
					h("span", { "aria-hidden": "true" }, (globalThis.__dshTavernT?.("transfer.4ad41a13") ?? "含对话配图"))
				),
				h("button", { type: "button", className: "dsh-tavern-btn primary", disabled: busy || loadingCatalog || !stats.count, onClick: submitExport }, exportInfo ? (globalThis.__dshTavernT?.("transfer.5a2a77fe") ?? "打包中…") : (globalThis.__dshTavernT?.("transfer.95d33861") ?? "生成导出包"))
			) : null
		)
	}

	function register(input) {
		const ctx = input.ctx
		const regTab = typeof registerTab === "function" ? registerTab : (svc, desc) => svc.registerTab(desc)
		return ctx.effect(() => regTab(ctx.betterSidebar, {
			id: "dsh-tavern:transfer",
			title: (globalThis.__dshTavernT?.("transfer.408b2790") ?? "导出与导入"),
			order: 7,
			single: true,
			keepMounted: false,
			component: function (props) {
				return React.createElement(TavernTransferPanel, props)
			}
		}), "dsh-tavern: transfer tab")
	}

	return Object.freeze({ register, openImport })
}

const transferFeature = createTransferFeatureModule()
