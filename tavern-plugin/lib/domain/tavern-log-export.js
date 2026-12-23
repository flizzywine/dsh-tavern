import { createMvuDiagnosticExport, diagnosticZip, redactDiagnostic } from './mvu-diagnostics.js'
import { OFFICIAL_MVU_VERSION, inspectOfficialMvuAsset } from './official-mvu-assets.js'
import { createPresetDiagnostics } from './preset-diagnostics.js'

function str(value) {
  return value === undefined || value === null ? '' : String(value)
}

export function createTavernLogExporter({
  chatForSession, sessionStore, agentRegistry, backgroundParentSessionId, getPersistence, getSessionQuery, getAttachments,
  readChatCard, readCardExtensions, worldBooks, tavernRemoteAssets,
  mvuDiagnostics, compatibilityDiagnostics, apiDiagnostics, displayRuntimeStore,
  performanceDiagnostics, requestPerformance, sessionProjection, applicationUpdater, fullTemplateRuntime, readRuntime,
  runtimeLogs
}) {
  // Captures from the diagnostics store, falling back to ones old saves kept inline.
  async function displayDiagnosticFrames(chat) {
    const stored = await displayRuntimeStore.recent(chat.id).catch(() => ({}))
    return (chat.messages || []).filter(message => message.displayRuntime).slice(-20).flatMap(message => {
      const runtime = message.displayRuntime.version === 2 ? stored[String(message.turn)] : message.displayRuntime
      return (runtime?.frames || []).map(frame => ({ turn: message.turn, partIndex: frame.partIndex, panelId: frame.panelId, placement: frame.placement, capturedAt: frame.capturedAt, console: frame.console, errors: frame.errors, network: frame.network }))
    })
  }

  // No bound Tavern conversation (e.g. opened from the card library before any game started):
  // still worth a bundle, since the performance/runtime data it carries is process-level, not per-session.
  async function exportProcessDiagnostics() {
    const notes = ['这份诊断包没有绑定到具体的 Tavern 对话：不含剧情、人物卡、预设或正文，只有服务端请求耗时、最近警告/报错与运行环境。',
      'performance/summary.json 是当前服务进程和最近上报浏览器的限量性能摘要，不限于某一局；重启服务会清空。接口耗时可能包含模型或生图等待，不代表主线程卡顿。浏览器长任务仅统计超过 100ms 的任务；不支持该 API 时不代表没有卡顿。']
    const entries = []
    const performanceContent = JSON.stringify({ ...performanceDiagnostics.read(), requests: requestPerformance.read(), replyProjection: sessionProjection.stats() })
    entries.push({ path: 'performance/summary.json', content: performanceContent })
    const logLines = runtimeLogs ? runtimeLogs.read() : []
    entries.push({ path: 'logs/runtime.json', content: JSON.stringify(logLines) })
    let updateDiagnostics
    try { updateDiagnostics = applicationUpdater?.diagnostics?.() } catch {}
    if (updateDiagnostics) {
      entries.push({ path: 'update/diagnostics.json', content: JSON.stringify(redactDiagnostic(updateDiagnostics)) })
      notes.push('update/diagnostics.json 为本机更新记录，包含检查来源、回退原因和安装结果；限量保留，不补录安装此版本前的故障。')
    }
    const environment = { runtime: { ...readRuntime(), platform: process.platform, arch: process.arch, nodeVersion: process.version } }
    entries.push({ path: 'environment.json', content: JSON.stringify(redactDiagnostic(environment), null, 2) })
    entries.push({ path: 'README.txt', content: notes.join('\n') })
    return { filename: 'dsh-tavern-diagnostics-process-' + Date.now() + '.zip', buffer: diagnosticZip(entries) }
  }

  return async function exportTavernLogs(requestedSessionId, options = {}) {
    let sessionId = str(requestedSessionId)
    let chat = await chatForSession(sessionId)
    // Opened from a background session: export its game's logs, which include this session.
    if (!chat) {
      let header = (sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session)?.header
      if (!header && sessionId) {
        try {
          const handle = await getPersistence().open(sessionId, 'read')
          try { header = handle.header } finally { await handle.close() }
        } catch {}
      }
      const parentId = str(backgroundParentSessionId(sessionId) || header?.parentSession)
      chat = parentId ? await chatForSession(parentId) : undefined
      if (chat) sessionId = parentId
    }
    if (!chat) {
      const exported = await exportProcessDiagnostics()
      if (options && options.format === 'buffer') return { filename: exported.filename, buffer: exported.buffer, bytes: exported.buffer.length }
      return { filename: exported.filename, base64: exported.buffer.toString('base64') }
    }
    const diagnostic = await mvuDiagnostics.read(sessionId)
    const backgroundSessionIds = [...new Set(diagnostic.records.map(record => record.traceSessionId).filter(Boolean))]
    let compatibilityDiagnostic
    try { compatibilityDiagnostic = await compatibilityDiagnostics.read(sessionId) }
    catch { compatibilityDiagnostic = { version: 1, records: [], error: '兼容能力诊断读取失败，仍导出其他日志。' } }
    const cardDiagnostics = { version: 1, capturedAt: Date.now(), source: 'export-time', cardPath: chat.cardPath, errors: [] }
    try { cardDiagnostics.card = await readChatCard(chat) }
    catch { cardDiagnostics.errors.push('人物卡读取失败') }
    try { cardDiagnostics.extensions = await readCardExtensions(chat.cardPath, chat) }
    catch { cardDiagnostics.errors.push('脚本与正则配置读取失败') }
    try {
      const worldbook = cardDiagnostics.card ? await worldBooks.bound(chat.cardPath, cardDiagnostics.card, chat) : null
      cardDiagnostics.worldbook = worldbook ? { source: worldbook.source, document: worldbook.view.raw } : null
    } catch { cardDiagnostics.errors.push('绑定世界书读取失败') }
    let presetDiagnostics
    try {
      const extensions = cardDiagnostics.extensions || {}
      const pinned = await tavernRemoteAssets.pinExtensions(extensions)
      presetDiagnostics = createPresetDiagnostics(chat, { ...extensions, regexScripts: pinned.regexScripts })
    } catch {
      presetDiagnostics = { ...createPresetDiagnostics(chat, cardDiagnostics.extensions || {}),
        error: '远程正则解析失败，ordered 保留解析前配置。' }
    }
    const exported = await createMvuDiagnosticExport({
      presetDiagnostics, cardDiagnostics,
      performanceDiagnostics: { ...performanceDiagnostics.read(), requests: requestPerformance.read(), replyProjection: sessionProjection.stats() },
      updateDiagnostics: applicationUpdater.diagnostics(),
      sessionId, backgroundSessionIds,
      displayDiagnostics: { version: 1, frames: await displayDiagnosticFrames(chat) },
      apiDiagnostics: await apiDiagnostics.read(sessionId).catch(() => null),
      compatibilityDiagnostics: compatibilityDiagnostic,
      store: mvuDiagnostics, sessions: sessionStore, persistence: getPersistence(),
      query: getSessionQuery(), attachments: getAttachments(),
      environment: {
        templateRuntime: await fullTemplateRuntime.inspect(sessionId),
        mvu: OFFICIAL_MVU_VERSION, mvuAsset: inspectOfficialMvuAsset(),
        runtime: { ...readRuntime(), platform: process.platform, arch: process.arch, nodeVersion: process.version }
      }
    })
    if (options && options.format === 'buffer') return { filename: exported.filename, buffer: exported.buffer, bytes: exported.buffer.length }
    return { filename: exported.filename, base64: exported.buffer.toString('base64') }
  }
}
