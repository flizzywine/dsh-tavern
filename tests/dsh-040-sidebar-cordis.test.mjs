import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

import { compareDshVersions } from '../tavern-plugin/lib/domain/host-compatibility.js'
import { connectionRequestRejection } from '../tavern-plugin/lib/http/host-fence.js'
import * as dreamSkin from '../tavern-plugin/packages/dsh-dream-skin/lib/index.js'
import * as dshTavern from '../tavern-plugin/packages/dsh-tavern/index.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const readText = rel => readFileSync(path.join(ROOT, rel), 'utf8')
const readBytes = rel => readFileSync(path.join(ROOT, rel))

function parseRangeCore(version) {
  const match = String(version || '').trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/)
  return match && {
    major: Number(match[1]),
    minor: match[2] === undefined ? 0 : Number(match[2]),
    patch: match[3] === undefined ? 0 : Number(match[3]),
    pre: match[4] || '',
  }
}

// Mirror dsh-app-boot's evaluatePluginCompatibility() semver matching (includePrerelease: true).
function satisfiesRangeIncludePrerelease(version, range) {
  return String(range || '').split('||').some(clause => {
    const tokens = clause.trim().split(/\s+/).filter(Boolean)
    return tokens.length > 0 && tokens.every(token => {
      for (const [prefix, fn] of [['>=', c => c >= 0], ['<=', c => c <= 0], ['>', c => c > 0], ['<', c => c < 0], ['=', c => c === 0]]) {
        if (token.startsWith(prefix)) {
          const parsed = parseRangeCore(token.slice(prefix.length))
          assert.ok(parsed, `Unsupported comparator token: ${token}`)
          const target = `${parsed.major}.${parsed.minor}.${parsed.patch}${parsed.pre ? `-${parsed.pre}` : ''}`
          return fn(compareDshVersions(version, target))
        }
      }
      return compareDshVersions(version, token) === 0
    })
  })
}

function splitDiffSections(patchText) {
  const sections = new Map()
  const parts = patchText.split(/^diff --git /m).slice(1)
  for (const part of parts) {
    const header = part.slice(0, part.indexOf('\n'))
    const match = header.match(/^a\/(.+) b\/(.+)$/)
    assert.ok(match, `Malformed diff header: ${header}`)
    assert.equal(match[1], match[2], `Expected in-place diff for ${header}`)
    sections.set(match[1], `diff --git ${part}`)
  }
  return sections
}

function splitHunks(sectionText) {
  return sectionText.split(/^@@ /m).slice(1).map(body => `@@ ${body}`)
}

function reconstructPatchedResolveWorkspacePath(hunkText) {
  const lines = hunkText.split('\n').slice(1)
  const kept = []
  let inside = false
  for (const line of lines) {
    if (line.startsWith('-')) continue
    const code = (line.startsWith('+') || line.startsWith(' ')) ? line.slice(1) : line
    if (!inside && code.includes('const resolveWorkspacePath = (workspaceId) => {')) {
      inside = true
    }
    if (inside) {
      kept.push(code)
      if (/^\t\};$/.test(code)) break
    }
  }
  if (!inside) assert.fail(`Failed to find resolveWorkspacePath in hunk:\n${hunkText}`)
  // Unified diff includes 3 lines of trailing context, which stops after `return;` in installClues' catch block.
  const openBraces = (kept.join('\n').match(/\{/g) || []).length
  const closeBraces = (kept.join('\n').match(/\}/g) || []).length
  if (openBraces - closeBraces === 2) kept.push('\t\t}', '\t};')
  const source = kept.join('\n')
  assert.ok(source.includes('resolveWorkspacePath'), `Failed to extract resolveWorkspacePath from hunk:\n${hunkText}`)
  return source
}

// Mirror dsh-app-boot's applyPatches() ordering: bundle layers, then user profile cordis.patch.yml.
function simulateCordisApplyPatches(baseRows, patchEntries) {
  const rows = structuredClone(baseRows)
  const warnings = []
  for (const patch of patchEntries) {
    if (patch.insert) {
      for (const inserted of patch.insert) rows.push(structuredClone(inserted))
      continue
    }
    const target = rows.find(row => row.id === patch.id)
    if (!target) {
      warnings.push(`patch: entry ${patch.id} not found`)
      continue
    }
    if ('disabled' in patch) target.disabled = patch.disabled
    if ('config' in patch) target.config = structuredClone(patch.config)
  }
  return { rows, warnings }
}

function parseTopLevelCordisRows(yamlText) {
  const rows = []
  const lines = yamlText.replace(/\r\n/g, '\n').split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const idMatch = line.match(/^- id:\s*(\S+)\s*$/)
    if (!idMatch) { i += 1; continue }
    const entry = { id: idMatch[1] }
    i += 1
    while (i < lines.length && !/^- /.test(lines[i])) {
      const sub = lines[i]
      if (/^\s*$/.test(sub) || /^\s*#/.test(sub)) { i += 1; continue }
      const disabledMatch = sub.match(/^  disabled:\s*(true|false)\s*$/)
      if (disabledMatch) {
        entry.disabled = disabledMatch[1] === 'true'
        i += 1
        continue
      }
      if (/^  config:\s*$/.test(sub)) {
        entry.config = {}
        i += 1
        while (i < lines.length && /^    \S/.test(lines[i])) {
          const kv = lines[i].match(/^    ([^:\s]+):\s*(.+?)\s*$/)
          if (kv) entry.config[kv[1]] = kv[2].replace(/^['"]|['"]$/g, '')
          i += 1
        }
        continue
      }
      i += 1
    }
    rows.push(entry)
  }
  return rows
}

test('patches/dsh-better-sidebar@0.36.0.patch: LF line endings, expected file set, keepMounted, clues v3, <0.4.0-0 || 0.4.0-alpha.1 || 0.4.0-alpha.2 || 0.4.0-rc.1, and no renameWorkspaceEntry', () => {
  const rawBytes = readBytes('patches/dsh-better-sidebar@0.36.0.patch')
  assert.equal(rawBytes.includes(0x0d), false, 'patch must use LF line endings only (no CR bytes)')

  const patchText = rawBytes.toString('utf8')
  assert.match(patchText, /^diff --git a\//, 'patch must start with git unified diff header')
  assert.equal(patchText.includes('renameWorkspaceEntry'), false, 'patch must NOT modify renameWorkspaceEntry')

  const sections = splitDiffSections(patchText)
  assert.deepEqual([...sections.keys()].sort(), [
    'lib/client.js',
    'lib/clues.js',
    'lib/index.js',
    'lib/types/client/service.d.ts',
    'package.json',
    'src/client/native/index.ts',
    'src/client/service.ts',
    'src/clues/index.ts',
    'src/clues/install-actions.ts',
  ])

  // keepMounted port from 0.35.1
  for (const file of ['lib/client.js', 'src/client/native/index.ts']) {
    const section = sections.get(file)
    assert.ok(section.includes('+						keepMounted: descriptor.keepMounted !== false,') || section.includes('+        keepMounted: descriptor.keepMounted !== false,'), `${file} must support descriptor.keepMounted !== false`)
    assert.ok(section.includes('+						keepMounted: false,') || section.includes('+        keepMounted: false,'), `${file} must set FILES_KIND keepMounted: false`)
  }
  for (const file of ['src/client/service.ts', 'lib/types/client/service.d.ts']) {
    const section = sections.get(file)
    assert.match(section, /^\+\s*keepMounted\?: boolean;?\s*$/m, `${file} must declare keepMounted?: boolean`)
  }

  // clues Workspace v3 fallback sites: 2 source files + 3 compiled hunks (1 in lib/clues.js, 2 in lib/index.js)
  for (const file of ['src/clues/index.ts', 'src/clues/install-actions.ts', 'lib/clues.js']) {
    const section = sections.get(file)
    assert.ok(section.includes('defaultEnvironmentId'), `${file} must fall back via workspace.defaultEnvironmentId`)
    assert.ok(section.includes('environments?.mainDirectory?.('), `${file} must call registry.environments.mainDirectory`)
  }
  const indexHunks = splitHunks(sections.get('lib/index.js'))
  assert.equal(indexHunks.length, 2, 'lib/index.js must patch both installClueActions and installClues')
  for (const hunk of indexHunks) {
    assert.ok(hunk.includes('defaultEnvironmentId'), 'each lib/index.js clues hunk must inspect defaultEnvironmentId')
    assert.ok(hunk.includes('environments?.mainDirectory?.('), 'each lib/index.js clues hunk must fall back to environments.mainDirectory')
  }

  // The sidebar supports its existing 0.3 line and the reviewed 0.4 previews.
  const pkgSection = sections.get('package.json')
  const addedRanges = [...pkgSection.matchAll(/^\+\s+"(@deepseek-ai\/dsh-[^"]+|dsh)":\s+"([^"]+)",?\s*$/gm)]
  assert.equal(addedRanges.length, 15, 'expected engines.dsh + 14 @deepseek-ai/dsh-* peerDependencies')
  for (const [, key, range] of addedRanges) {
    assert.equal(range, '>=0.3.0-rc.1 <0.4.0-0 || 0.4.0-alpha.1 || 0.4.0-alpha.2 || 0.4.0-rc.1', `${key} must be strictly >=0.3.0-rc.1 <0.4.0-0 || 0.4.0-alpha.1 || 0.4.0-alpha.2 || 0.4.0-rc.1`)
    for (const okVer of ['0.3.0-rc.1', '0.3.1', '0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1']) {
      assert.equal(satisfiesRangeIncludePrerelease(okVer, range), true, `${key} (${range}) must accept ${okVer}`)
    }
    for (const badVer of ['0.2.3', '0.4.0-alpha.0', '0.4.0-alpha.3', '0.4.0', '0.5.0-alpha.1', '0.5.0']) {
      assert.equal(satisfiesRangeIncludePrerelease(badVer, range), false, `${key} (${range}) must reject ${badVer}`)
    }
  }
})

test('patches/dsh-better-sidebar@0.36.0.patch: compiled clues resolveWorkspacePath handles legacy path and Workspace v3 defaultEnvironmentId', () => {
  const sections = splitDiffSections(readText('patches/dsh-better-sidebar@0.36.0.patch'))
  const compiledSites = [
    ['lib/clues.js#installClues', splitHunks(sections.get('lib/clues.js'))[0]],
    ['lib/index.js#installClueActions', splitHunks(sections.get('lib/index.js'))[0]],
    ['lib/index.js#installClues', splitHunks(sections.get('lib/index.js'))[1]],
  ]

  for (const [label, hunk] of compiledSites) {
    const fnCode = reconstructPatchedResolveWorkspacePath(hunk)
    const makeResolver = registry => vm.runInNewContext(
      `${fnCode}\nresolveWorkspacePath;`,
      { ctx: { get: name => name === 'workspaceRegistry' ? registry : undefined } },
    )

    // 1. Legacy 0.2/0.3 workspace with .path: uses .path directly without calling environments.mainDirectory
    let mainDirCalls = 0
    const legacyResolver = makeResolver({
      get: id => id === 'ws-legacy' ? { id, path: '/legacy/workspace' } : undefined,
      environments: { mainDirectory() { mainDirCalls += 1; return '/unexpected' } },
    })
    assert.equal(legacyResolver('ws-legacy'), '/legacy/workspace', `${label}: legacy workspace.path`)
    assert.equal(mainDirCalls, 0, `${label}: legacy path must not call mainDirectory`)

    // 2. Workspace v3 without .path: falls back to environments.mainDirectory(workspace.defaultEnvironmentId)
    const lookedUpEnvs = []
    const v3Resolver = makeResolver({
      get: id => {
        if (id === 'ws-v3') return { id, defaultEnvironmentId: 'env-1' }
        if (id === 'ws-empty-path') return { id, path: '', defaultEnvironmentId: 'env-2' }
        if (id === 'ws-no-env') return { id }
        if (id === 'ws-throwing-env') return { id, defaultEnvironmentId: 'env-missing' }
        return undefined
      },
      environments: {
        mainDirectory(envId) {
          lookedUpEnvs.push(envId)
          if (envId === 'env-1') return '/v3/main-workspace'
          if (envId === 'env-2') return '/v3/fallback-workspace'
          if (envId === 'env-missing') throw new Error('environment missing')
          return undefined
        },
      },
    })
    assert.equal(v3Resolver('ws-v3'), '/v3/main-workspace', `${label}: v3 defaultEnvironmentId resolution`)
    assert.equal(v3Resolver('ws-empty-path'), '/v3/fallback-workspace', `${label}: empty path falls back to v3`)
    assert.equal(v3Resolver('ws-unknown'), undefined, `${label}: unknown workspace returns undefined`)
    assert.equal(v3Resolver('ws-no-env'), undefined, `${label}: missing defaultEnvironmentId returns undefined`)
    assert.equal(v3Resolver('ws-throwing-env'), undefined, `${label}: throwing mainDirectory degrades cleanly to undefined`)
    assert.deepEqual(lookedUpEnvs, ['env-1', 'env-2', 'env-missing'], `${label}: only calls mainDirectory for valid env IDs`)

    // 3. Missing registry / missing environments degrades cleanly
    assert.equal(makeResolver(undefined)('ws-v3'), undefined, `${label}: missing registry`)
    assert.equal(makeResolver({ get: () => ({ id: 'ws-v3', defaultEnvironmentId: 'env-1' }) })('ws-v3'), undefined, `${label}: missing environments`)
  }
})

test('tavern-plugin/cordis.patch.yml: disables session-environment, defaults auxiliary-model-session-title to primary, preserves user overrides and <0.4.0 skip', async () => {
  const source = readText('tavern-plugin/cordis.patch.yml')

  // Concise explanatory comments must accompany both entries
  assert.match(source, /environment\/change[\s\S]*?- id: session-environment\r?\n  disabled: true/)
  assert.match(source, /third-party \/ local model[\s\S]*?- id: auxiliary-model-session-title\r?\n  config:\r?\n    model: primary/)

  let parsedRows
  try {
    const yaml = await import('yaml')
    const doc = yaml.parseDocument(source)
    assert.equal(doc.errors.length, 0, `YAML parse errors: ${doc.errors.map(e => e.message).join('; ')}`)
    parsedRows = doc.toJS()
  } catch (error) {
    if (error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    parsedRows = parseTopLevelCordisRows(source)
  }

  const sessionEnvRow = parsedRows.find(row => row?.id === 'session-environment')
  assert.deepEqual(sessionEnvRow, { id: 'session-environment', disabled: true })

  const auxTitleRow = parsedRows.find(row => row?.id === 'auxiliary-model-session-title')
  assert.deepEqual(auxTitleRow, { id: 'auxiliary-model-session-title', config: { model: 'primary' } })

  // 0.4.0 host base: Tavern bundle applies both overrides, and user profile cordis.patch.yml takes precedence
  const base040 = [
    { id: 'session-environment', name: '@deepseek-ai/dsh-session-environment' },
    { id: 'auxiliary-model-session-title', name: '@deepseek-ai/dsh-auxiliary-model/slot', config: { model: 'auxiliary' } },
  ]
  const bundleOnly = simulateCordisApplyPatches(base040, [sessionEnvRow, auxTitleRow])
  assert.deepEqual(bundleOnly.warnings, [])
  assert.equal(bundleOnly.rows.find(r => r.id === 'session-environment').disabled, true)
  assert.deepEqual(bundleOnly.rows.find(r => r.id === 'auxiliary-model-session-title').config, { model: 'primary' })

  const userOverride = [{ id: 'auxiliary-model-session-title', config: { model: { provider: 'deepseek-official', model: 'deepseek-flash' } } }]
  const withUserOverride = simulateCordisApplyPatches(base040, [sessionEnvRow, auxTitleRow, ...userOverride])
  assert.deepEqual(withUserOverride.warnings, [])
  assert.deepEqual(
    withUserOverride.rows.find(r => r.id === 'auxiliary-model-session-title').config,
    { model: { provider: 'deepseek-official', model: 'deepseek-flash' } },
    'explicit user override in profile cordis.patch.yml must win over Tavern bundle default',
  )

  // <0.4.0 host base without these rows: warns and skips cleanly without failing startup
  const baseLegacy = [{ id: 'approval', name: '@deepseek-ai/dsh-user-approval', config: { policy: 'ask' } }]
  const legacyResult = simulateCordisApplyPatches(baseLegacy, [sessionEnvRow, auxTitleRow])
  assert.equal(legacyResult.rows.length, 1)
  assert.deepEqual(legacyResult.rows[0], baseLegacy[0])
  assert.equal(legacyResult.warnings.length, 2)
})

test('Cordis colon-first fallback site 1: host-fence.js connectionRequestRejection', () => {
  const livePeer = { id: 'p1', signal: { aborted: false } }
  const connection = { isTrustedRequest: () => true }
  const colonAuth = { authenticate: () => ({ rejection: 401 }) }
  const dotAuth = { authenticate: () => ({ peer: livePeer }) }

  // Prefer connection:authentication over connection.authentication (both with and without peer)
  for (const peer of [livePeer, undefined]) {
    const calls = []
    const ctx = {
      get(key) {
        calls.push(key)
        if (key === 'connection:authentication') return colonAuth
        if (key === 'connection.authentication') return dotAuth
        return undefined
      },
    }
    assert.equal(connectionRequestRejection(connection, { headers: {} }, { peer, ctx }), 401)
    assert.deepEqual(calls, ['connection:authentication'])
  }

  // Fall back to connection.authentication when colon key is absent (0.2.3/0.3.x)
  for (const peer of [livePeer, undefined]) {
    const calls = []
    const ctx = {
      get(key) {
        calls.push(key)
        if (key === 'connection.authentication') return { authenticate: () => ({ rejection: 403 }) }
        return undefined
      },
    }
    assert.equal(connectionRequestRejection(connection, { headers: {} }, { peer, ctx }), 403)
    assert.deepEqual(calls, ['connection:authentication', 'connection.authentication'])
  }
})

test('Cordis colon-first fallback site 2: dsh-dream-skin/lib/index.js connectionRejection', async t => {
  const home = mkdtempSync(path.join(tmpdir(), 'tavern-dream-skin-colon-'))
  const savedHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (savedHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = savedHome
    rmSync(home, { recursive: true, force: true })
  })

  async function invoke(services, peer) {
    let handler
    const calls = []
    dreamSkin.apply({
      effect: fn => fn(),
      get(key) {
        calls.push(key)
        return services[key]
      },
      webServer: { register: row => { if (row.path === '/dream-skin/api') handler = row.handler } },
    })
    const req = Readable.from([Buffer.from(JSON.stringify({ method: 'get' }))])
    req.method = 'POST'
    req.headers = { host: '127.0.0.1:4000', 'content-type': 'application/json' }
    const res = { status: 0, body: '', writeHead(code) { this.status = code }, end(text) { this.body = text } }
    await handler(req, res, peer)
    return { status: res.status, calls }
  }

  const livePeer = { id: 'p1', signal: { aborted: false } }
  const connection = { trustedHosts: [], isTrustedRequest: () => true }

  // Prefer connection:authentication on both peer and non-peer branches
  for (const peer of [livePeer, undefined]) {
    const result = await invoke({
      connection,
      'connection:authentication': { authenticate: () => ({ rejection: 401 }) },
      'connection.authentication': { authenticate: () => ({ peer: livePeer }) },
    }, peer)
    assert.equal(result.status, 401)
    assert.ok(result.calls.includes('connection:authentication'))
    assert.equal(result.calls.includes('connection.authentication'), false)
  }

  // Fall back to connection.authentication when colon key is absent
  for (const peer of [livePeer, undefined]) {
    const result = await invoke({
      connection,
      'connection.authentication': { authenticate: () => ({ peer: livePeer }) },
    }, peer)
    assert.equal(result.status, 200)
    const colonIdx = result.calls.indexOf('connection:authentication')
    const dotIdx = result.calls.indexOf('connection.authentication')
    assert.ok(colonIdx >= 0 && dotIdx > colonIdx, 'must check connection:authentication before connection.authentication')
  }
})

test('Cordis colon-first fallback site 3: dsh-tavern/index.js rejectRequest', async () => {
  assert.deepEqual(dshTavern.inject, ['connection', 'profileContext', 'webServer'], 'static inject must stay 0.2/0.3 compatible')

  async function invokeFallbackRoute(services) {
    let prefixRoute
    const calls = []
    dshTavern.apply({
      get(key) {
        calls.push(key)
        return services[key]
      },
      connection: { rpc: { handle() { throw new Error('force direct route fallback') } } },
      webServer: { register: route => { if (route.kind === 'prefix' && route.path === '/profile-bridge') prefixRoute = route } },
      effect: fn => fn(),
    })
    assert.ok(prefixRoute, 'expected fallback /profile-bridge prefix route')
    const req = Readable.from([Buffer.from(JSON.stringify({ type: 'client-request', rpcId: 'r1', method: 'status' }))])
    req.method = 'POST'
    req.url = '/profile-bridge/status'
    req.headers = { host: '127.0.0.1:3080' }
    const res = {
      headersSent: false,
      status: 0,
      body: '',
      writeHead(code) { this.status = code; this.headersSent = true },
      end(text) { this.body = String(text ?? '') },
      destroy() {},
    }
    await prefixRoute.handler(req, res, undefined)
    return { status: res.status, calls }
  }

  const connection = { isTrustedRequest: () => true }

  // Prefer connection:authentication when present
  const colonRes = await invokeFallbackRoute({
    connection,
    'connection:authentication': { authenticate: () => ({ rejection: 401 }) },
    'connection.authentication': { authenticate: () => ({ peer: { id: 'ok' } }) },
  })
  assert.equal(colonRes.status, 401)
  assert.ok(colonRes.calls.includes('connection:authentication'))
  assert.equal(colonRes.calls.includes('connection.authentication'), false)

  // Fall back to connection.authentication when colon key is absent
  const dotRes = await invokeFallbackRoute({
    connection,
    'connection.authentication': { authenticate: () => ({ rejection: 401 }) },
  })
  assert.equal(dotRes.status, 401)
  const colonIdx = dotRes.calls.indexOf('connection:authentication')
  const dotIdx = dotRes.calls.indexOf('connection.authentication')
  assert.ok(colonIdx >= 0 && dotIdx > colonIdx, 'must try connection:authentication before connection.authentication')
})

test('Cordis colon-first fallback site 4: dsh-tavern-stage/lib/clip/clip-export-stage.js connectionRejection', () => {
  const source = readText('tavern-plugin/packages/dsh-tavern-stage/lib/clip/clip-export-stage.js')
  const start = source.indexOf('function connectionRejection(ctx, req, peer)')
  const end = source.indexOf('// GET/HEAD /dsh-tavern-stage/clip-file', start)
  assert.ok(start > 0 && end > start, 'connectionRejection helper must exist in clip-export-stage.js')
  const connectionRejection = vm.runInNewContext(`${source.slice(start, end)}\nconnectionRejection;`, {})

  const livePeer = { id: 'p1', signal: { aborted: false } }
  const connection = { isTrustedRequest: () => true }

  // Prefer connection:authentication on both peer and non-peer branches
  for (const peer of [livePeer, undefined]) {
    const calls = []
    const ctx = {
      get(key) {
        calls.push(key)
        if (key === 'connection') return connection
        if (key === 'connection:authentication') return { authenticate: () => ({ rejection: 401 }) }
        if (key === 'connection.authentication') return { authenticate: () => ({ peer: livePeer }) }
        return undefined
      },
    }
    assert.equal(connectionRejection(ctx, { headers: {} }, peer), 401)
    assert.deepEqual(calls, ['connection', 'connection:authentication'])
  }

  // Fall back to connection.authentication when colon key is absent
  for (const peer of [livePeer, undefined]) {
    const calls = []
    const ctx = {
      get(key) {
        calls.push(key)
        if (key === 'connection') return connection
        if (key === 'connection.authentication') return { authenticate: () => ({ rejection: 403 }) }
        return undefined
      },
    }
    assert.equal(connectionRejection(ctx, { headers: {} }, peer), 403)
    assert.deepEqual(calls, ['connection', 'connection:authentication', 'connection.authentication'])
  }
})

test('Cordis colon-first fallback site 5: dsh-tavern-remote src/client.ts, lib/client.js, and lib/types/client.js', async () => {
  const srcTs = stripTypeScriptTypes(readText('tavern-plugin/packages/dsh-tavern-remote/src/client.ts'))
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
  const libTypesJs = readText('tavern-plugin/packages/dsh-tavern-remote/lib/types/client.js')
    .replace(/^import .*$/gm, '')
    .replace(/^export /gm, '')
  const bundleJs = readText('tavern-plugin/packages/dsh-tavern-remote/lib/client.js')

  class FakeSnapshotStream {
    constructor(stream, options) { this.stream = stream; this.options = options }
    start() {}
    dispose() { return Promise.resolve() }
  }
  class FakeCarrierError extends Error {}

  function loadVariant(variant) {
    if (variant === 'src/client.ts' || variant === 'lib/types/client.js') {
      const code = variant === 'src/client.ts' ? srcTs : libTypesJs
      return vm.runInNewContext(`${code}\n;({ apply, inject })`, {
        RemoteSnapshotStream: FakeSnapshotStream,
        RemoteStreamCarrierError: FakeCarrierError,
        TYPERT_REMOTE: {},
        setTimeout,
        clearTimeout,
      })
    }
    let descriptor
    vm.runInNewContext(bundleJs, {
      setTimeout,
      clearTimeout,
      window: { __ModuleLoader__: { load(value) { descriptor = value } } },
    })
    assert.equal(descriptor?.id, 'dsh-tavern-remote')
    return descriptor.factory(id => {
      assert.equal(id, '@deepseek-ai/dsh-api-gateway/client')
      return { RemoteSnapshotStream: FakeSnapshotStream, RemoteStreamCarrierError: FakeCarrierError }
    })
  }

  for (const variant of ['src/client.ts', 'lib/types/client.js', 'lib/client.js']) {
    const mod = loadVariant(variant)
    assert.deepEqual(Array.from(mod.inject), ['remote'], `${variant}: static inject must stay ['remote']`)

    // 1. Prefer remote:tavernSignals when present
    const colonCalls = []
    let colonService
    const disposeColon = await mod.apply({
      remote: { async $mount() { return async () => {} }, $stream: opts => opts },
      get(key) {
        colonCalls.push(key)
        if (key === 'remote:tavernSignals') return { follow: async function* () {}, control: async function* () { yield JSON.stringify({ via: 'colon' }) } }
        if (key === 'remote.tavernSignals') return { follow: async function* () {}, control: async function* () { yield JSON.stringify({ via: 'dot' }) } }
        return undefined
      },
      provide(name, value) { assert.equal(name, 'tavernSessionSignals'); colonService = value },
    })
    assert.deepEqual(colonCalls, ['remote:tavernSignals'], `${variant}: must query remote:tavernSignals first and stop on hit`)
    assert.deepEqual(JSON.parse(JSON.stringify(await colonService.control('syncSession', {}))), { via: 'colon' }, `${variant}: must use colon service`)
    await disposeColon()

    // 2. Fall back to remote.tavernSignals when colon key is absent
    const dotCalls = []
    let dotService
    const disposeDot = await mod.apply({
      remote: { async $mount() { return async () => {} }, $stream: opts => opts },
      get(key) {
        dotCalls.push(key)
        if (key === 'remote.tavernSignals') return { follow: async function* () {}, control: async function* () { yield JSON.stringify({ via: 'dot' }) } }
        return undefined
      },
      provide(name, value) { assert.equal(name, 'tavernSessionSignals'); dotService = value },
    })
    assert.deepEqual(dotCalls, ['remote:tavernSignals', 'remote.tavernSignals'], `${variant}: must fall back to remote.tavernSignals`)
    assert.deepEqual(JSON.parse(JSON.stringify(await dotService.control('syncSession', {}))), { via: 'dot' }, `${variant}: must use dot fallback service`)
    await disposeDot()
  }
})

test('Cordis colon-first fallback site 6: subagent-header-menu.js resolveSubagentStatusStore', () => {
  const source = readText('tavern-plugin/src/client/features/subagent-header-menu.js')
  const start = source.indexOf('function resolveSubagentStatusStore(ctx)')
  const end = source.indexOf('function SubagentStatusHookBridge', start)
  assert.ok(start > 0 && end > start, 'resolveSubagentStatusStore must exist in subagent-header-menu.js')
  const resolveSubagentStatusStore = vm.runInNewContext(`${source.slice(start, end)}\nresolveSubagentStatusStore;`, {})

  const colonStore = { getSnapshot: () => new Map([['a', { running: true }]]), subscribe: () => () => {} }
  const dotStore = { getSnapshot: () => new Map([['b', { running: false }]]), subscribe: () => () => {} }
  const nestedStore = { getSnapshot: () => new Map([['c', { running: true }]]), subscribe: () => () => {} }

  // 1. Prefer uiSession:sessionStatus when present
  const colonCalls = []
  assert.equal(resolveSubagentStatusStore({
    get(key) {
      colonCalls.push(key)
      if (key === 'uiSession:sessionStatus') return colonStore
      if (key === 'uiSession.sessionStatus') return dotStore
      return undefined
    },
  }), colonStore)
  assert.deepEqual(colonCalls, ['uiSession:sessionStatus'])

  // 2. Fall back to uiSession.sessionStatus when colon key is absent
  const dotCalls = []
  assert.equal(resolveSubagentStatusStore({
    get(key) {
      dotCalls.push(key)
      if (key === 'uiSession.sessionStatus') return dotStore
      return undefined
    },
  }), dotStore)
  assert.deepEqual(dotCalls, ['uiSession:sessionStatus', 'uiSession.sessionStatus'])

  // 3. Fall back to nested uiSession.sessionStatus when both flat keys are absent
  const nestedCalls = []
  assert.equal(resolveSubagentStatusStore({
    get(key) {
      nestedCalls.push(key)
      if (key === 'uiSession') return { sessionStatus: nestedStore }
      return undefined
    },
  }), nestedStore)
  assert.deepEqual(nestedCalls, ['uiSession:sessionStatus', 'uiSession.sessionStatus', 'uiSession'])
})
