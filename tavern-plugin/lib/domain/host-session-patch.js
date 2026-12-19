// In-memory host/client patch. Official package files stay unchanged.
// Version-independent by design: it is gated on its anchors (each must match
// exactly once) and a startup self-test, never on a DSH version or file hash,
// so a DSH release that leaves these validators alone needs no Tavern change.
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, sep } from 'node:path'
import { hostRequireCandidates } from './host-package-resolution.js'
import { abortCurrentLogReads, currentLogReadHook, patchCurrentLogReads, shareCurrentLogRead } from './host-current-log-reads.js'
import { registerMemoryTrimmer } from './memory-budget.js'
import { createLinuxSessionPublisher, createWindowsSessionPublisher } from './session-upgrade-publication.js'

export async function prepareExpandedPatch(runtime) {
  const marker = 'dsh-tavern/required-session-patch-v1'
  const require = createRequire(join(runtime, 'package.json'))
  const loadKoffi = async () => {
    const persistenceRequire = createRequire(require.resolve('@deepseek-ai/dsh-session-persistence-jsonl'))
    return (await import(pathToFileURL(persistenceRequire.resolve('koffi')).href)).default
  }
  const publishWithoutLink = process.platform === 'win32' ? createWindowsSessionPublisher(loadKoffi)
    : process.platform === 'linux' ? createLinuxSessionPublisher(loadKoffi) : undefined
  const originalHashes = new Map()
  const urls = new Map()
  const compiledSources = new Map()
  const load = name => import(pathToFileURL(require.resolve(name)).href)
  // Tavern rollback preserves the original provider, so provider allowlists
  // cannot represent ownership. This experimental profile-wide fix permits
  // citations on replacement only, for every provider; append stays native.
  const own = "(event.surfaceOp?.op === 'replace')"
  async function source(name) {
    const path = require.resolve(name)
    const text = await readFile(path, 'utf8')
    originalHashes.set(path, createHash('sha256').update(text).digest('hex'))
    return { path, text }
  }
  function once(text, before, after) {
    assert.equal(text.split(before).length, 2, '补丁锚点已变化（DSH 改动了这段校验代码）：' + before)
    return text.replace(before, after)
  }
  const patchCacheDir = (() => {
    const home = process.env.DSH_TAVERN_CLI_HOME || process.env.DSH_HOME || ''
    const dir = home ? join(home, '.cache', 'session-patch-modules') : join(os.tmpdir(), 'dsh-tavern-session-patch-modules')
    try { mkdirSync(dir, { recursive: true }); return dir } catch { return '' }
  })()
  function moduleUrlFor(code, tag) {
    if (patchCacheDir) {
      try {
        const hash = createHash('sha256').update(code).digest('hex').slice(0, 24)
        const file = join(patchCacheDir, `${tag.replace(/[^a-z0-9._-]+/gi, '_')}-${hash}.mjs`)
        if (!existsSync(file)) {
          const tmp = `${file}.tmp-${process.pid}`
          writeFileSync(tmp, code, 'utf8')
          renameSync(tmp, file)
        }
        return pathToFileURL(file).href
      } catch {}
    }
    return 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
  }
  async function compile(name, transform = text => text) {
    const { path, text } = await source(name)
    const localRequire = createRequire(path)
    function resolveSpecifier(specifier) {
      if (urls.has(specifier)) return urls.get(specifier)
      if (/^(node:|file:|data:)/.test(specifier)) return specifier
      return pathToFileURL(localRequire.resolve(specifier)).href
    }
    // Rewritten modules cannot resolve bare specifiers. Rewrite both static and
    // dynamic imports (Windows persistence lazily `import("koffi")`).
    let modified = transform(text)
    modified = modified.replace(/\bfrom\s+"([^"]+)"/g, (_, specifier) => 'from ' + JSON.stringify(resolveSpecifier(specifier)))
    modified = modified.replace(/\bfrom\s+'([^']+)'/g, (_, specifier) => 'from ' + JSON.stringify(resolveSpecifier(specifier)))
    modified = modified.replace(/\bimport\s*\(\s*"([^"]+)"\s*\)/g, (_, specifier) => 'import(' + JSON.stringify(resolveSpecifier(specifier)) + ')')
    modified = modified.replace(/\bimport\s*\(\s*'([^']+)'\s*\)/g, (_, specifier) => 'import(' + JSON.stringify(resolveSpecifier(specifier)) + ')')
    modified = modified.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path).href))
    const url = moduleUrlFor(modified, name)
    urls.set(name, url)
    compiledSources.set(name, modified)
    return import(url)
  }
  function facade(name, selectedExports) {
    const text = `export * from ${JSON.stringify(pathToFileURL(require.resolve(name)).href)};\nexport { ${selectedExports.join(', ')} } from ${JSON.stringify(urls.get(name))};`
    urls.set(name, moduleUrlFor(text, name + '-facade'))
  }
  const pkg = JSON.parse(await readFile(require.resolve('@deepseek-ai/dsh-session/package.json'), 'utf8'))
  function canResolve(name) {
    try { require.resolve(name); return true } catch { return false }
  }
  const splitLayout = canResolve('@deepseek-ai/dsh-session-store')
  let Session, createProbeSession, patchedSurface, patchedSurfacePrototype, patchedSession = null, patchedSessionStore = null
  let probeCtx = null, probeSessionDataService = null
  if (splitLayout) {
    const nativeSession = await load('@deepseek-ai/dsh-session')
    const nativeSessionStore = await load('@deepseek-ai/dsh-session-store')
    const { ArraySessionData, ReadonlyArraySessionData, SessionDataService } = await load('@deepseek-ai/dsh-session-data')
    Session = nativeSessionStore.Session
    const { buildSessionHeader, checkSessionLog } = nativeSession
    const needsSessionDataService = typeof SessionDataService === 'function' && (
      ArraySessionData.length >= 2
      || (Object.getPrototypeOf(ArraySessionData)?.length ?? 0) >= 2
      || (typeof ReadonlyArraySessionData === 'function' && ReadonlyArraySessionData.length >= 2)
      || typeof SessionDataService.prototype?.register === 'function'
    )
    if (needsSessionDataService) {
      if (canResolve('@deepseek-ai/cordis')) {
        const { Context } = await load('@deepseek-ai/cordis')
        probeCtx = new Context()
        probeSessionDataService = new SessionDataService(probeCtx)
      } else {
        probeSessionDataService = new SessionDataService({ effect: () => () => {}, on: () => () => {}, get: () => undefined, logger: console })
      }
    }
    createProbeSession = (id, SessionClass = Session, header = undefined) => {
      const log = checkSessionLog(id, header ?? buildSessionHeader(id, {}), undefined, undefined, 'snapshot')
      return SessionClass.fromData(
        probeSessionDataService ? new ArraySessionData(log, probeSessionDataService) : new ArraySessionData(log),
        { mode: 'create' },
      )
    }
    // 0.2.3-alpha.4+ splits @deepseek-ai/dsh-session (definitions/validators)
    // from @deepseek-ai/dsh-session-store (Session, SessionStore, SurfaceManager, foldSurface).
    patchedSession = await compile('@deepseek-ai/dsh-session', text => once(text,
      'if (event.type === "assistant/message" && raw !== void 0) throw',
      `if (event.type === "assistant/message" && raw !== void 0 && !${own}) throw`))
    // Only the in-memory cloned vocabulary understands this required marker.
    // Stock readers refuse the archive instead of treating the edit as a torn tail.
    patchedSession.KNOWN_SESSION_EVENT_TYPES.add(marker)
    // Preserve public class identities: only validation and vocabulary are replaced.
    const sessionFacadeExports = ['adoptSessionEvent', 'snapshotSessionEvent', 'assertSourceEventReferences', 'checkSessionLog', 'KNOWN_SESSION_EVENT_TYPES']
    if (Object.hasOwn(patchedSession, 'validateSurfaceMetadata')) sessionFacadeExports.push('validateSurfaceMetadata')
    facade('@deepseek-ai/dsh-session', sessionFacadeExports)
    patchedSessionStore = await compile('@deepseek-ai/dsh-session-store', text =>
      Object.hasOwn(nativeSessionStore, 'SurfaceManager') ? text : text + '\nexport { SurfaceManager };')
    facade('@deepseek-ai/dsh-session-store', ['foldSurface', 'validateSessionLog'])
    patchedSurface = patchedSessionStore
    patchedSurfacePrototype = patchedSessionStore.SurfaceManager?.prototype
      || Object.getPrototypeOf(createProbeSession('patch-patched-surface-probe', patchedSessionStore.Session).surface)
  } else {
    ;({ Session } = await load('@deepseek-ai/dsh-session'))
    createProbeSession = (id, SessionClass = Session, header = undefined) => header
      ? SessionClass.create(id, undefined, header)
      : SessionClass.create(id)
    patchedSurface = await compile('@deepseek-ai/dsh-session/surface', text => once(text,
      "if (event.type === 'assistant/message' && raw !== undefined) {",
      `if (event.type === 'assistant/message' && raw !== undefined && !${own}) {`))
    patchedSurfacePrototype = patchedSurface.SurfaceManager.prototype
  }
  const surfacePrototype = Object.getPrototypeOf(createProbeSession('patch-prototype-probe', Session).surface)
  const surfaceKeys = splitLayout
    ? ['validateNext', '_processDelta', 'prepareBatch']
    : ['validateNext', '_processDelta']
  const surfaceDescriptors = Object.fromEntries(surfaceKeys.map(key => [key, Object.getOwnPropertyDescriptor(surfacePrototype, key)]))
  // Append admission, coverage validation, and system-head protection stay native.
  for (const key of surfaceKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(patchedSurfacePrototype, key)
    assert.ok(descriptor, 'SurfaceManager 补丁目标方法缺失：' + key)
    Object.defineProperty(surfacePrototype, key, descriptor)
  }
  const originalAppend = Session.prototype.append
  const markedSessions = new WeakSet()
  Session.prototype.append = function (type, data, ...args) {
    if (type === 'assistant/message' && args[0]?.surfaceOp?.op === 'replace' && !markedSessions.has(this)) {
      if (!this.snapshotEvents().some(event => event.type === marker)) {
        originalAppend.call(this, marker, { version: 1, hostVersion: pkg.version })
      }
      markedSessions.add(this)
    }
    return originalAppend.call(this, type, data, ...args)
  }
  const restoreSurface = () => {
    Session.prototype.append = originalAppend
    for (const [key, descriptor] of Object.entries(surfaceDescriptors)) {
      if (descriptor) Object.defineProperty(surfacePrototype, key, descriptor)
      else delete surfacePrototype[key]
    }
    void probeCtx?.fiber?.dispose?.()?.catch?.(() => {})
  }
  try {
    if (!splitLayout) {
      // Stored-event adoption has another bundled copy of the local validator.
      // Cloned storage modules use this copy; the already-live Session service
      // keeps its original identity and the prototype patch above.
      patchedSession = await compile('@deepseek-ai/dsh-session', text => once(text,
        'if (event.type === "assistant/message" && raw !== void 0) throw',
        `if (event.type === "assistant/message" && raw !== void 0 && !${own}) throw`))
      // Only the in-memory cloned vocabulary understands this required marker.
      // Stock readers refuse the archive instead of treating the edit as a torn tail.
      patchedSession.KNOWN_SESSION_EVENT_TYPES.add(marker)
      // Preserve public class identities: service owners and error consumers
      // imported those classes before this patch. Only validation is replaced.
      facade('@deepseek-ai/dsh-session', ['adoptSessionEvent', 'snapshotSessionEvent', 'foldSurface', 'KNOWN_SESSION_EVENT_TYPES'])
    }
    const patchedPersistence = await compile('@deepseek-ai/dsh-session-persistence', text =>
      `import * as NativeErrors from ${JSON.stringify(pathToFileURL(require.resolve('@deepseek-ai/dsh-session-persistence')).href)};\n` +
      text.replace(/\bnew (Session\w+Error)\(/g, 'new NativeErrors.$1(').replace(/\binstanceof (Session\w+Error)\b/g, 'instanceof NativeErrors.$1'))
    facade('@deepseek-ai/dsh-session-persistence', ['validateStoredEvents'])
    await compile('@deepseek-ai/dsh-session-format-v2-to-v3', text => once(text,
      'if (event.type === "assistant/message" && sources !== void 0) throw',
      `if (event.type === "assistant/message" && sources !== void 0 && !${own}) throw`))
    const migration = await compile('@deepseek-ai/dsh-session-format-v3-to-v4')
    migration.RELEASED_V3_EVENT_TYPES.add(marker)
    const catalogs = await compile('@deepseek-ai/dsh-session-format-catalog')
    const { sessionFormatCatalog: catalog } = catalogs
    // 0.2.1 exposes the plugin apply() rather than the backend class; 0.2.3+
    // exports JsonlSessionPersistence directly. Export it only when absent.
    const nativeJsonl = await load('@deepseek-ai/dsh-session-persistence-jsonl')
    const { JsonlSessionPersistence: PatchedPersistence } = await compile('@deepseek-ai/dsh-session-persistence-jsonl',
      text => patchCurrentLogReads(Object.hasOwn(nativeJsonl, 'JsonlSessionPersistence') ? text : text + '\nexport { JsonlSessionPersistence };'))
    // Guard #74: Windows create/rename path does `await import("koffi")`. If the
    // bare specifier survived into the rewritten module, new chats fail immediately.
    {
      const decoded = compiledSources.get('@deepseek-ai/dsh-session-persistence-jsonl')
        ?? (() => {
          const encoded = urls.get('@deepseek-ai/dsh-session-persistence-jsonl')
          return String(encoded).startsWith('file:')
            ? readFileSync(fileURLToPath(encoded), 'utf8')
            : Buffer.from(String(encoded).slice(String(encoded).indexOf(',') + 1), 'base64').toString('utf8')
        })()
      assert.doesNotMatch(decoded, /\bimport\s*\(\s*["']koffi["']\s*\)/)
      if (decoded.includes('koffi')) assert.match(decoded, /\bimport\s*\(\s*"file:[^"]*koffi[^"]*"\s*\)/)
    }
    const nativeQuery = await load('@deepseek-ai/dsh-session-query')
    const extraQueryExports = ['SessionCorpus', 'SessionObservationReader'].filter(name => !Object.hasOwn(nativeQuery, name))
    const query = await compile('@deepseek-ai/dsh-session-query', text =>
      `import { SessionQueryError as NativeQueryError } from ${JSON.stringify(pathToFileURL(require.resolve('@deepseek-ai/dsh-session-query')).href)};\n` +
      text.replace(/\bnew SessionQueryError\(/g, 'new NativeQueryError(').replace(/\binstanceof SessionQueryError\b/g, 'instanceof NativeQueryError') +
      (extraQueryExports.length ? `\nexport { ${extraQueryExports.join(', ')} };` : ''))
    const patchedSessionData = canResolve('@deepseek-ai/dsh-session-data-persisted')
      ? await compile('@deepseek-ai/dsh-session-data-persisted')
      : null
    const { path: clientPath, text: originalClient } = await source('@deepseek-ai/dsh-api-session-controller/client')
    // DSH 0.2.2-rc.2 minifies the browser bundle and uses template literals.
    const clientAnchor = /\bif\s*\(event\.type\s*===\s*(?:"assistant\/message"|`assistant\/message`)\s*&&\s*raw\s*!==\s*void 0(?=\)\s*throw\b)/g
    assert.equal(originalClient.match(clientAnchor)?.length ?? 0, 1, '浏览器会话补丁锚点已变化：assistant/message 的 sourceEventSeqs 校验')
    const readClientSource = () => readFileSync(clientPath, 'utf8').replace(clientAnchor, match => `${match} && !${own}`)
    urls.clear()
    compiledSources.clear()
    const undoPersistence = []
    const patchedSessionDataInstances = new WeakSet()
    const sessionDataPatchToken = Symbol('dsh-tavern.patched-session-data')
    function runProbeSession(id) {
      const probe = createProbeSession(id, Session, { id, version: 4, createdAt: 0, isSeeded: false, delegationDepth: 0 })
      const reply = text => ({ turn: 1, step: 1, stream: [], message: { id: 'probe-' + text, role: 'assistant', content: [{ type: 'text', text }], source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-projection' } } })
      probe.append('turn/start', { turn: 1 })
      probe.append('step/start', { turn: 1, step: 1 })
      probe.append('user/message', { id: 'probe-input', role: 'user', content: [{ type: 'text', text: 'input' }], source: { kind: 'user' }, turn: 1, step: 1 }, { surfaceOp: 'append' })
      const original = probe.append('assistant/message', reply('original'), { surfaceOp: 'append' })
      probe.append('assistant/message', reply('edited'), { surfaceOp: { op: 'replace', startSeq: original.seq, endSeq: original.seq }, sourceEventSeqs: [original.seq] })
      probe.append('step/end', { turn: 1, step: 1 })
      probe.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
      const text = probe.deriveMessages().at(-1)?.content?.find(part => part.type === 'text')?.text
      assert.equal(text, 'edited', '会话补丁自检失败：替换后的回复没有生效')
      return { id, probe }
    }
    let persistedSelfTestError = null
    if (patchedSessionData) {
      try {
        const proto = patchedSessionData.PersistedSessionDataService?.prototype
        assert.equal(typeof proto?.openRead, 'function', 'PersistedSessionDataService.prototype.openRead 缺失')
        assert.equal(typeof proto?.openWrite, 'function', 'PersistedSessionDataService.prototype.openWrite 缺失')
        const probeId = 'dsh-tavern-patch-self-test-persisted'
        const { probe } = runProbeSession(probeId)
        const events = structuredClone(probe.snapshotEvents())
        const header = structuredClone(probe.header)
        const mockPersistence = {
          async open(id) {
            assert.equal(id, probeId)
            return {
              header: structuredClone(header),
              inheritedEventCount: 0,
              async read() { return { events: structuredClone(events), eventState: 'detached' } },
              async append() {},
              async close() {},
            }
          },
        }
        let persistedProbeCtx = null
        let probeServiceCtx
        if (canResolve('@deepseek-ai/cordis')) {
          const { Context } = await load('@deepseek-ai/cordis')
          persistedProbeCtx = new Context()
          persistedProbeCtx.provide('sessionPersistence', mockPersistence)
          probeServiceCtx = persistedProbeCtx
        } else {
          probeServiceCtx = { get: name => (name === 'sessionPersistence' ? mockPersistence : undefined), effect: () => () => {}, on: () => () => {}, logger: console }
        }
        try {
          const service = new patchedSessionData.PersistedSessionDataService(probeServiceCtx)
          const readData = await proto.openRead.call(service, probeId)
          assert.equal(readData.header.id, probeId, 'PersistedSessionDataService.prototype.openRead 返回会话不匹配')
          assert.equal(readData.snapshotEvents().length, events.length, 'PersistedSessionDataService.prototype.openRead 丢失事件')
          if (probeSessionDataService) {
            assert.equal(readData.service, service, 'ReadonlyPersistedSessionData.#service 私有域未保留')
            assert.ok(readData.getStates(), 'ReadonlyPersistedSessionData.getStates 不可用')
          }
          await readData.close?.()
          const writeData = await proto.openWrite.call(service, probeId)
          assert.equal(writeData.writable, true, 'PersistedSessionDataService.prototype.openWrite 未返回可写数据')
          assert.equal(writeData.snapshotEvents().length, events.length, 'PersistedSessionDataService.prototype.openWrite 丢失事件')
          if (probeSessionDataService) {
            assert.equal(writeData.service, service, 'PersistedSessionData.#service 私有域未保留')
          }
          await writeData.close?.()
        } finally {
          await persistedProbeCtx?.fiber?.dispose?.()
        }
      } catch (error) {
        persistedSelfTestError = error
      }
    }
    // Prove the relaxation end to end before any live instance is touched: an
    // in-memory session replaces an assistant reply while citing it, and the
    // patched stored-event validator accepts the result.
    function selfTest() {
      const { id, probe } = runProbeSession('dsh-tavern-patch-self-test')
      patchedPersistence.validateStoredEvents({ id }, structuredClone(probe.snapshotEvents()))
      if (patchedSessionStore) {
        patchedSessionStore.validateSessionLog(probe.header, structuredClone(probe.snapshotEvents()), 0, 'detached')
      }
      if (patchedSessionData) {
        const proto = patchedSessionData.PersistedSessionDataService?.prototype
        assert.equal(typeof proto?.openRead, 'function', 'PersistedSessionDataService.prototype.openRead 缺失')
        assert.equal(typeof proto?.openWrite, 'function', 'PersistedSessionDataService.prototype.openWrite 缺失')
        if (persistedSelfTestError) throw persistedSelfTestError
      }
    }
    return {
      catalog, patchedSurface, patchedSession, get clientSource() { return readClientSource() }, marker, selfTest,
      migration: { ...catalogs, historicalChildCatalogSource: migration.historicalChildCatalogSource, publishWithoutLink },
      patchQuery(instance) {
        assert.equal(instance._observations.cache.size, 0, 'Install before querying Session history')
        for (const [target, prototype] of [
          [instance, query.SessionQueryEngine.prototype],
          [instance._corpus, query.SessionCorpus.prototype],
          [instance._observations, query.SessionObservationReader.prototype],
        ]) {
          const keys = Reflect.ownKeys(prototype).filter(key => key !== 'constructor')
          const descriptors = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(target, key)]))
          for (const key of keys) Object.defineProperty(target, key, Object.getOwnPropertyDescriptor(prototype, key))
          undoPersistence.push(() => {
            for (const [key, descriptor] of descriptors) {
              if (descriptor) Object.defineProperty(target, key, descriptor)
              else delete target[key]
            }
          })
        }
      },
      patchPersistence(instance) {
        // Existing handles must be closed before this experimental installation.
        // Install own methods on ONE backend instance, not its shared prototype.
        assert.equal(instance.tracker.openHandles.size, 0, 'Install before opening Session handles')
        assert.equal(instance.tracker.writers.size, 0, 'Install before acquiring Session writers')
        const keys = Reflect.ownKeys(PatchedPersistence.prototype).filter(key => key !== 'constructor')
        const descriptors = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(instance, key)]))
        descriptors.set(currentLogReadHook, Object.getOwnPropertyDescriptor(instance, currentLogReadHook))
        const format = instance.generationFormat
        for (const key of keys) Object.defineProperty(instance, key, Object.getOwnPropertyDescriptor(PatchedPersistence.prototype, key))
        Object.defineProperty(instance, currentLogReadHook, {
          configurable: true,
          value(version, id, path, revision, signal, read) {
            return shareCurrentLogRead(this, version, id, path, revision, signal, read)
          }
        })
        const rawReadGenerationHeader = instance.readGenerationHeader
        if (typeof rawReadGenerationHeader === 'function') {
          const HEADER_CACHE_MAX = 256
          const headerHome = process.env.DSH_TAVERN_CLI_HOME || process.env.DSH_HOME || ''
          const headerCacheFile = headerHome ? join(headerHome, '.cache', 'session-header-cache-v1.json') : ''
          const headerCache = new Map()
          const setHeaderCache = (k, v) => {
            headerCache.delete(k)
            headerCache.set(k, v)
            while (headerCache.size > HEADER_CACHE_MAX) headerCache.delete(headerCache.keys().next().value)
          }
          if (headerCacheFile) {
            try {
              const parsed = JSON.parse(readFileSync(headerCacheFile, 'utf8'))
              if (parsed && parsed.v === 1 && parsed.entries && typeof parsed.entries === 'object') {
                for (const [k, v] of Object.entries(parsed.entries)) setHeaderCache(k, v)
              }
            } catch {}
          }
          let flushTimer = null
          let flushing = false
          let flushDirty = false
          let flushDisposed = false
          const flushHeaderCache = async () => {
            if (!headerCacheFile || flushDisposed) return
            if (flushing) { flushDirty = true; return }
            flushing = true
            try {
              do {
                flushDirty = false
                const payload = JSON.stringify({ v: 1, entries: Object.fromEntries(headerCache) })
                await mkdir(join(headerHome, '.cache'), { recursive: true })
                const tmp = `${headerCacheFile}.tmp-${process.pid}-${Date.now()}`
                await writeFile(tmp, payload, 'utf8')
                await rename(tmp, headerCacheFile)
              } while (flushDirty && !flushDisposed)
            } catch {} finally {
              flushing = false
            }
          }
          const scheduleFlush = () => {
            if (!headerCacheFile || flushDisposed) return
            if (flushTimer) return
            flushTimer = setTimeout(() => {
              flushTimer = null
              void flushHeaderCache()
            }, 1500)
            flushTimer.unref?.()
          }
          instance.readGenerationHeader = async function cachedReadGenerationHeader(selected, expectedId, signal) {
            const sourcePath = selected?.sourcePath
            if (typeof sourcePath === 'string' && sourcePath) {
              try {
                const info = await stat(sourcePath)
                const cached = headerCache.get(sourcePath)
                if (cached && cached.size === info.size && cached.mtimeMs === info.mtimeMs
                  && (!expectedId || cached.metadata?.header?.id === expectedId)) {
                  setHeaderCache(sourcePath, cached)
                  return structuredClone(cached.metadata)
                }
                const metadata = await rawReadGenerationHeader.call(this, selected, expectedId, signal)
                if (metadata && metadata.header && typeof metadata.header.id === 'string') {
                  setHeaderCache(sourcePath, { size: info.size, mtimeMs: info.mtimeMs, metadata: structuredClone(metadata) })
                  scheduleFlush()
                }
                return metadata
              } catch (error) {
                if (error?.code === 'ENOENT') return rawReadGenerationHeader.call(this, selected, expectedId, signal)
                throw error
              }
            }
            return rawReadGenerationHeader.call(this, selected, expectedId, signal)
          }
          const untrimHeader = registerMemoryTrimmer('host-session-header-cache', () => {
            headerCache.clear()
          })
          undoPersistence.push(() => { untrimHeader(); flushDisposed = true; if (flushTimer) { clearTimeout(flushTimer); flushTimer = null } })
        }
        const rawListGenerations = instance.listGenerations
        if (typeof rawListGenerations === 'function' && typeof instance.mapSessionDirectories === 'function') {
          if (!descriptors.has('listGenerations')) {
            descriptors.set('listGenerations', Object.getOwnPropertyDescriptor(instance, 'listGenerations'))
          }
          const genHome = process.env.DSH_TAVERN_CLI_HOME || process.env.DSH_HOME || ''
          const genCacheFile = genHome ? join(genHome, '.cache', 'session-generations-cache-v1.json') : ''
          let genCache = null
          let genCheckedAt = 0
          let genInFlight = null
          let genFlushTimer = null
          let genFlushing = false
          let genFlushDirty = false
          let genDisposed = false
          if (genCacheFile) {
            try {
              const parsed = JSON.parse(readFileSync(genCacheFile, 'utf8'))
              if (parsed && parsed.v === 1 && typeof parsed.stamp === 'string' && Array.isArray(parsed.generations)) genCache = parsed
            } catch {}
          }
          const flushGenCache = async () => {
            if (!genCacheFile || !genCache || genDisposed) return
            if (genFlushing) { genFlushDirty = true; return }
            genFlushing = true
            try {
              do {
                genFlushDirty = false
                const payload = JSON.stringify(genCache)
                await mkdir(join(genHome, '.cache'), { recursive: true })
                const tmp = `${genCacheFile}.tmp-${process.pid}-${Date.now()}`
                await writeFile(tmp, payload, 'utf8')
                await rename(tmp, genCacheFile)
              } while (genFlushDirty && !genDisposed)
            } catch {} finally {
              genFlushing = false
            }
          }
          const scheduleGenFlush = () => {
            if (!genCacheFile || genDisposed || genFlushTimer) return
            genFlushTimer = setTimeout(() => {
              genFlushTimer = null
              void flushGenCache()
            }, 1500)
            genFlushTimer.unref?.()
          }
          const computeProjectStamp = async (signal) => {
            // The host selects generation names in each session directory.
            // Publishing or removing one leaves the project directory untouched.
            const parts = await instance.mapSessionDirectories(async dir => {
              signal?.throwIfAborted()
              const info = await stat(dir, { bigint: true })
              return [dir, `${info.dev}:${info.ino}:${info.mtimeNs}:${info.ctimeNs}`]
            }, signal)
            return 'directories-v2:' + JSON.stringify(parts.sort(([a], [b]) => a.localeCompare(b)))
          }
          instance.listGenerations = async function cachedListGenerations(signal) {
            if (genCacheFile) {
              try {
                const now = Date.now()
                if (genCache && now - genCheckedAt < 250) {
                  return structuredClone(genCache.generations)
                }
                if (!genInFlight) {
                  genInFlight = (async () => {
                    const stamp = await computeProjectStamp(signal)
                    if (genCache && genCache.stamp === stamp) {
                      genCheckedAt = Date.now()
                      return genCache.generations
                    }
                    const generations = await rawListGenerations.call(this, signal)
                    genCache = { v: 1, stamp, generations: structuredClone(generations) }
                    genCheckedAt = Date.now()
                    scheduleGenFlush()
                    return genCache.generations
                  })().finally(() => { genInFlight = null })
                }
                const list = await genInFlight
                return structuredClone(list)
              } catch (error) {
                if (signal?.aborted) throw error
              }
            }
            return rawListGenerations.call(this, signal)
          }
          const untrimGen = registerMemoryTrimmer('host-session-gen-cache', () => {
            genCache = null
            genCheckedAt = 0
          })
          undoPersistence.push(() => { untrimGen(); genDisposed = true; if (genFlushTimer) { clearTimeout(genFlushTimer); genFlushTimer = null } })
        }
        instance.generationFormat = {
          ...format,
          currentVersion: catalog.currentVersion,
          createRestore: header => catalog.createRestore(header, { recovery: 'strict', validation: 'current' }),
          encodeHeader: (header, count) => catalog.encodeCurrentHeader(header, count),
          encodeEvent: event => catalog.encodeCurrentEvent(event),
        }
        instance.coldLogMemo.clear()
        const untrimColdLog = registerMemoryTrimmer('host-session-cold-log-memo', () => {
          instance.coldLogMemo?.clear?.()
        })
        undoPersistence.push(() => {
          untrimColdLog()
          abortCurrentLogReads(instance)
          for (const [key, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(instance, key, descriptor)
            else delete instance[key]
          }
          instance.generationFormat = format
          instance.coldLogMemo.clear()
        })
      },
      patchSessionData(instance) {
        const target = instance?.[Symbol.for('cordis.original')] || instance
        if (!patchedSessionData || !target || typeof target !== 'object') return false
        if (patchedSessionDataInstances.has(target) || target[sessionDataPatchToken] === sessionDataPatchToken) return false
        const prototype = patchedSessionData.PersistedSessionDataService?.prototype
        if (!prototype) return false
        const keys = ['createData', 'openWrite', 'openRead'].filter(key => typeof prototype[key] === 'function')
        if (!keys.length || keys.some(key => typeof target[key] !== 'function')) return false
        const descriptors = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(target, key)]))
        const tokenDescriptor = Object.getOwnPropertyDescriptor(target, sessionDataPatchToken)
        for (const key of keys) Object.defineProperty(target, key, Object.getOwnPropertyDescriptor(prototype, key))
        Object.defineProperty(target, sessionDataPatchToken, { value: sessionDataPatchToken, configurable: true })
        patchedSessionDataInstances.add(target)
        undoPersistence.push(() => {
          patchedSessionDataInstances.delete(target)
          if (tokenDescriptor) Object.defineProperty(target, sessionDataPatchToken, tokenDescriptor)
          else delete target[sessionDataPatchToken]
          for (const [key, descriptor] of descriptors) {
            if (descriptor) Object.defineProperty(target, key, descriptor)
            else delete target[key]
          }
        })
        return true
      },
      async verifyFilesUnchanged() {
        const hashes = []
        for (const [path, sha256] of originalHashes) {
          const current = createHash('sha256').update(await readFile(path, 'utf8')).digest('hex')
          assert.equal(current, sha256)
          hashes.push({ packageFile: path.split('/node_modules/').at(-1), sha256 })
        }
        return hashes
      },
      dispose() {
        for (const undo of undoPersistence.splice(0).reverse()) undo()
        restoreSurface()
      },
    }
  } catch (error) {
    restoreSurface()
    throw error
  }
}

export const SESSION_PATCH_PROTOCOL = 1
const INSTALLED = Symbol.for('dsh-tavern.host-session-patch.v1')

// 0.2.1-rc.2 适配：一个宿主安装根里必须能解析出补丁用到的全部包，否则「解析到的宿主包与
// 正在运行的会话存储不是同一份」只是碰运气。表里的包全部来自同一个 @deepseek-ai 目录。
const HOST_PATCH_PACKAGES = Object.freeze([
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-session-persistence',
  '@deepseek-ai/dsh-session-persistence-jsonl',
  '@deepseek-ai/dsh-session-query',
  '@deepseek-ai/dsh-session-format-catalog',
  '@deepseek-ai/dsh-session-format-v2-to-v3',
  '@deepseek-ai/dsh-api-session-controller/client',
])

// 宿主安装根按固定优先级挑选（见 host-package-resolution.js）：
//   1. 归档宿主根 <resources>\app.asar\dsh\package.json —— 与宿主进程自己的模块加载器同源
//      （真机日志的 service.starting.entry 就在同一棵树下），实测解析结果逐字相同、模块命名
//      空间全等，因此补丁作用在宿主正在使用的那一份单例上；
//   2. 启动器入口（0.1.5 的 <resources>\app 真目录布局，或 DSH_DESKTOP_DSH_BOOTSTRAP）；
//   3. 插件自己的 node_modules —— 只在没有桌面宿主时（CLI / 测试夹具）才会命中。
// tavern-plugin 的 node_modules 里只有 5 个 @deepseek-ai 包的 npm 副本，且缺
// dsh-session-persistence；0.2.0 桌面下那个候选必然不完整，所以它排在最后，绝不作为回退
// 拼出第二份 dsh-session。
export async function defaultHostRequire(persistence, options = {}) {
  const { resolvable } = hostRequireCandidates({ names: HOST_PATCH_PACKAGES, env: options.env, argv: options.argv })
  if (!resolvable.length) throw new Error('无法解析宿主 DSH 包')
  if (!persistence) return resolvable[0].require
  for (const candidate of resolvable) {
    const loaded = await import(pathToFileURL(candidate.require.resolve('@deepseek-ai/dsh-session-persistence')).href)
    if (Object.values(loaded).some(exported => typeof exported === 'function' && persistence instanceof exported)) return candidate.require
  }
  throw new Error('解析到的宿主包与正在运行的会话存储不是同一份')
}

function runtimeRoot(sessionFile) {
  const parts = sessionFile.split(sep)
  const index = parts.lastIndexOf('node_modules')
  if (index <= 0) throw new Error('无法从宿主包路径定位安装根目录')
  return parts.slice(0, index).join(sep)
}

const MAX_SESSION_PATCH_PAGES = 256
const HEADLESS_PAGE = Symbol('dsh-tavern-headless-page')

function rememberPage(map, page, value) {
  map.delete(page)
  map.set(page, value)
  if (map.size > MAX_SESSION_PATCH_PAGES) map.delete(map.keys().next().value)
}

function createHandle(fields) {
  const pageContext = new AsyncLocalStorage()
  const readyPages = new Map()
  const failedPages = new Map()
  const handle = {
    protocol: SESSION_PATCH_PROTOCOL,
    status: fields.status,
    serverReady: fields.status === 'ready',
    hostVersion: fields.hostVersion || '',
    reason: fields.reason || '',
    get clientSource() {
      return typeof fields.readClientSource === 'function' ? fields.readClientSource() : (fields.clientSource || '')
    },
    runForPage(page, run) {
      const valid = typeof page === 'string' && /^[0-9a-f]{32}$/.test(page)
      return pageContext.run(valid ? page : null, run)
    },
    runHeadless(run) {
      return pageContext.run(HEADLESS_PAGE, run)
    },
    confirmClient(report = {}) {
      const page = pageContext.getStore()
      if (!this.serverReady || !page || page === HEADLESS_PAGE) return
      if (report.protocol === SESSION_PATCH_PROTOCOL && report.installed === true) {
        failedPages.delete(page)
        rememberPage(readyPages, page, true)
      } else {
        readyPages.delete(page)
        const reason = typeof report.reason === 'string' && report.reason.slice(0, 512)
        rememberPage(failedPages, page, reason || '客户端会话补丁没有装上')
      }
    },
    replacementAllowed() {
      const page = pageContext.getStore()
      if (!this.serverReady) return false
      if (page === HEADLESS_PAGE) return true
      // Host-owned jobs such as automatic polishing have no request context.
      // Keep their existing requirement that at least one page is ready.
      if (page === undefined) return readyPages.size > 0
      if (!readyPages.has(page)) return false
      rememberPage(readyPages, page, true)
      return true
    },
    blockReason() {
      if (this.serverReady) return failedPages.get(pageContext.getStore()) || '页面尚未完成会话补丁握手，请刷新后再试'
      return this.reason || '会话补丁未就绪'
    },
    attachSessionData() {
      return false
    },
    view() {
      const clientReady = Boolean(pageContext.getStore()) && this.replacementAllowed()
      return {
        protocol: this.protocol,
        status: this.status,
        ready: clientReady,
        serverReady: this.serverReady,
        clientReady,
        hostVersion: this.hostVersion,
        reason: this.serverReady && !clientReady ? this.blockReason() : this.reason,
      }
    },
  }
  return handle
}

export async function installHostSessionPatch({ hostRequire, persistence, query, sessionData } = {}) {
  let require
  try { require = hostRequire || await defaultHostRequire(persistence) }
  catch (error) {
    return createHandle({ status: 'failed', reason: '无法解析宿主 DSH 包：' + (error.message || error) })
  }
  let hostVersion = ''
  try {
    hostVersion = JSON.parse(readFileSync(require.resolve('@deepseek-ai/dsh-session/package.json'), 'utf8')).version || ''
  } catch (error) {
    return createHandle({ status: 'failed', reason: '无法读取宿主 Session 版本：' + (error.message || error) })
  }
  const loadSessionCatalog = async () => {
    const loaded = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-session-format-catalog')).href)
    return loaded.sessionFormatCatalog
  }
  const finish = fields => Object.assign(createHandle(fields), { loadSessionCatalog })
  if (persistence?.[INSTALLED]) {
    const installed = persistence[INSTALLED]
    if (!installed.loadSessionCatalog) installed.loadSessionCatalog = loadSessionCatalog
    if (sessionData) installed.attachSessionData?.(sessionData)
    return installed
  }
  const persistenceName = String(persistence?.constructor?.name || '')
  if (/sqlite/i.test(persistenceName) || (persistence && typeof persistence.db === 'object' && persistence.db !== null && !persistence.generationFormat)) {
    const reason = '当前宿主使用了实验性 SQLite 会话存储，酒馆正文编辑/回退补丁暂仅支持 JSONL 存储；请切换回 JSONL 会话存储后重试。'
    console.warn(`dsh-tavern: ${reason}`)
    return finish({ status: 'failed', hostVersion, reason })
  }
  if (!persistence?.tracker?.openHandles || !persistence?.tracker?.writers) {
    return finish({ status: 'failed', hostVersion, reason: '宿主没有 JSONL 会话存储，不能安装补丁' })
  }
  if (persistence.tracker.openHandles.size || persistence.tracker.writers.size) {
    return finish({ status: 'failed', hostVersion, reason: '会话已经打开，不能热替换。请重启后再使用正文编辑、回退和重新生成。' })
  }
  if (!query?._observations?.cache || !query?._corpus) {
    return finish({ status: 'failed', hostVersion, reason: '宿主会话查询尚未就绪，不能安装补丁' })
  }
  if (query._observations.cache.size) {
    return finish({ status: 'failed', hostVersion, reason: '会话查询缓存已经建立，不能安装补丁。请重启后再试。' })
  }
  let patch
  try {
    patch = await prepareExpandedPatch(runtimeRoot(require.resolve('@deepseek-ai/dsh-session')))
    patch.selfTest()
    patch.patchPersistence(persistence)
    patch.patchQuery(query)
    if (sessionData) patch.patchSessionData(sessionData)
  } catch (error) {
    try { patch?.dispose() } catch { /* The installer already restored what it changed. */ }
    return finish({ status: 'failed', hostVersion, reason: '会话补丁安装失败：' + (error.message || error) })
  }
  let disposed = false
  const handle = finish({ status: 'ready', hostVersion, readClientSource: () => patch.clientSource })
  handle.loadSessionCatalog = async () => patch.catalog
  handle.loadSessionMigration = async () => patch.migration
  handle.attachSessionData = instance => (disposed || !instance ? false : patch.patchSessionData(instance))
  handle.dispose = () => {
    if (disposed) return
    disposed = true
    patch.dispose()
  }
  Object.defineProperty(persistence, INSTALLED, { value: handle })
  return handle
}
