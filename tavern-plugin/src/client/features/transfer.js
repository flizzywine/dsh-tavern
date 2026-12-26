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

		const exportInfo = buildExportProgressInfo()
		return h(tavernModernUi.workbenches.ResourcesAndTransfer.TransferUi, { model: {
			busy, loadingCatalog, catalog, groups, parts, fileInput, bodyRef, mode, setMode, error,
			importing, stats, chatsSelected, includeImages, setIncludeImages, exported, exportInfo,
			exportRef, savingExport, openParts, setOpenParts, openImport, setOpenImport,
			refresh, chosenItems, totalBytes, partBytes, isSelected, togglePart, toggleItem,
			quickSelect, setSelected, setExported, fmtBytes, fmtTime, saveExport, submitExport,
			pickImportFile, readImportFile, downloadMigrationScript, planTotals, setPolicy,
			toggleImportPart, toggleImportItem, undoImport, setImporting, applyProgressText, applyImport,
			hasNativeDownload: function () { return typeof hasNativeTavernDownload === "function" && hasNativeTavernDownload() }
		} })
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
