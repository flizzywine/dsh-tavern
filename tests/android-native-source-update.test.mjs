import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import http from 'node:http'
import { lstat, mkdtemp, mkdir, readFile, readlink, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

import { patchAgyLinkDir } from '../android/native/shims/agy-link-patch.mjs'
import {
  agyDepsFingerprint,
  agyEndpoints,
  endpoints,
  extractTarGz,
  fingerprint,
  readLatestAgyManifest,
  readLatestManifest,
  runtimeFingerprint,
} from '../android/native/shims/source-update.mjs'

const TOOL = fileURLToPath(new URL('../android/native/shims/source-update.mjs', import.meta.url))

async function tree(overrides = {}, root) {
  root ||= await mkdtemp(path.join(os.tmpdir(), 'native-fp-'))
  const files = {
    'package.json': JSON.stringify({ name: 'x', version: '3.4.0', dependencies: { a: '1.0.0' }, dsh: { profile: { bundles: ['b'] } } }),
    'pnpm-lock.yaml': 'lock: 1\n',
    'tavern-plugin/package.json': JSON.stringify({ name: 'p', version: '1.0.0', dependencies: { c: '^2.0.0' } }),
    'tavern-plugin/pnpm-lock.yaml': 'lock: 2\n',
    'tavern-plugin/packages/remote/package.json': JSON.stringify({ name: 'r', version: '0.1.0', dependencies: { d: '1' } }),
    'patches/a@1.0.0.patch': 'diff\n',
    'config/dsh-compatibility.json': '{"supported":["0.2.1-rc.2"]}',
    'config/cli-runtime/package.json': '{"dependencies":{"@deepseek-ai/dsh":"0.2.1-rc.2"}}',
    'config/cli-runtime/package-lock.json': '{"lockfileVersion":3}',
    'tavern-plugin/lib/index.js': 'export {}\n',
    ...overrides,
  }
  for (const [rel, content] of Object.entries(files)) {
    if (content === null) continue
    await mkdir(path.dirname(path.join(root, rel)), { recursive: true })
    await writeFile(path.join(root, rel), content)
  }
  return root
}

test('原生 APK 热更新的依赖指纹：只看依赖，不看版本号和程序代码', async (t) => {
  const roots = []
  const make = async overrides => { const r = await tree(overrides); roots.push(r); return fingerprint(r) }
  t.after(() => Promise.all(roots.map(r => rm(r, { recursive: true, force: true }))))
  const base = await make()
  assert.equal(await make(), base, '相同内容指纹相同')
  assert.equal(await make({ 'package.json': JSON.stringify({ name: 'x', version: '3.5.0', dependencies: { a: '1.0.0' }, dsh: { profile: { bundles: ['b'] } } }) }), base, '只改版本号可以热更新')
  assert.equal(await make({ 'tavern-plugin/lib/index.js': 'export const changed = 1\n' }), base, '只改程序代码可以热更新')
  for (const [label, overrides] of [
    ['根依赖', { 'package.json': JSON.stringify({ name: 'x', version: '3.4.0', dependencies: { a: '1.0.1' }, dsh: { profile: { bundles: ['b'] } } }) }],
    ['profile bundles', { 'package.json': JSON.stringify({ name: 'x', version: '3.4.0', dependencies: { a: '1.0.0' }, dsh: { profile: { bundles: ['b', 'c'] } } }) }],
    ['锁文件', { 'pnpm-lock.yaml': 'lock: 9\n' }],
    ['插件锁文件', { 'tavern-plugin/pnpm-lock.yaml': 'lock: 9\n' }],
    ['子包依赖', { 'tavern-plugin/packages/remote/package.json': JSON.stringify({ name: 'r', version: '0.1.0', dependencies: { d: '2' } }) }],
    ['补丁', { 'patches/a@1.0.0.patch': 'diff 2\n' }],
    ['新增补丁', { 'patches/b@1.0.0.patch': 'diff\n' }],
    ['DSH 版本约束', { 'config/dsh-compatibility.json': '{"supported":["0.2.2"]}' }],
  ]) assert.notEqual(await make(overrides), base, `${label}变化需要补装依赖`)
})

test('只有 DSH 运行时变化才需要换安装包', async (t) => {
  const roots = []
  const make = async overrides => { const r = await tree(overrides); roots.push(r); return runtimeFingerprint(r) }
  t.after(() => Promise.all(roots.map(r => rm(r, { recursive: true, force: true }))))
  const base = await make()
  for (const overrides of [{ 'pnpm-lock.yaml': 'lock: 9\n' }, { 'patches/a@1.0.0.patch': 'diff 2\n' }, { 'config/dsh-compatibility.json': '{}' }]) {
    assert.equal(await make(overrides), base, '普通依赖变化在手机上补装')
  }
  assert.notEqual(await make({ 'config/cli-runtime/package.json': '{"dependencies":{"@deepseek-ai/dsh":"0.2.2"}}' }), base)
  assert.notEqual(await make({ 'config/cli-runtime/package-lock.json': '{"lockfileVersion":3,"x":1}' }), base)
})

const run = (root, ...args) => {
  const out = execFileSync(process.execPath, [TOOL, ...args, '--root', root], { encoding: 'utf8' })
  return JSON.parse(out.trim().split('\n').filter(line => line.startsWith('RESULT ')).pop().slice(7))
}
const exists = file => stat(file).then(() => true, () => false)

test('依赖有变化的更新：node_modules 复制给新源码，失败时源码与 profile 原样换回', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'native-swap-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const profile = path.join(root, 'home/.dsh-tavern/profiles/tavern')
  await tree({ 'node_modules/a/index.js': 'old-root', 'tavern-plugin/node_modules/c/index.js': 'old-plugin',
    '.native-source.json': JSON.stringify({ revision: 'old', sequence: 1 }) }, path.join(root, 'src'))
  await tree({ 'tavern-plugin/lib/index.js': 'export const v = 2\n', '.native-source.json': JSON.stringify({ revision: 'new', sequence: 2 }) }, path.join(root, 'src.next'))
  for (const [rel, content] of [['package.json', '{"v":1}'], ['cordis.patch.yml', 'user: 1\n'], ['node_modules/x/index.js', 'old-profile']]) {
    await mkdir(path.dirname(path.join(profile, rel)), { recursive: true })
    await writeFile(path.join(profile, rel), content)
  }

  assert.equal(run(root, 'swap', '--copy-modules').kind, 'swapped')
  assert.equal(await readFile(path.join(root, 'src/tavern-plugin/node_modules/c/index.js'), 'utf8'), 'old-plugin', '新源码拿到一份依赖')
  assert.equal(await readFile(path.join(root, 'src.prev/tavern-plugin/node_modules/c/index.js'), 'utf8'), 'old-plugin', '旧源码保持完整')
  assert.ok((run(root, 'backup', '--modules').saved).includes('home/.dsh-tavern/profiles/tavern/node_modules'))

  // 模拟安装器改动了一切
  await writeFile(path.join(profile, 'package.json'), '{"v":2}')
  await writeFile(path.join(profile, 'node_modules/x/index.js'), 'half-installed')
  await writeFile(path.join(root, 'src/tavern-plugin/node_modules/c/index.js'), 'half-installed')
  await mkdir(path.join(root, 'pnpm-store'), { recursive: true })

  const back = run(root, 'rollback')
  assert.equal(back.kind, 'rolled-back')
  assert.equal(back.source.revision, 'old')
  assert.equal(await readFile(path.join(root, 'src/tavern-plugin/node_modules/c/index.js'), 'utf8'), 'old-plugin')
  assert.equal(await readFile(path.join(root, 'src/node_modules/a/index.js'), 'utf8'), 'old-root')
  assert.equal(await readFile(path.join(profile, 'package.json'), 'utf8'), '{"v":1}')
  assert.equal(await readFile(path.join(profile, 'node_modules/x/index.js'), 'utf8'), 'old-profile')
  assert.equal(await readFile(path.join(profile, 'cordis.patch.yml'), 'utf8'), 'user: 1\n')
  for (const leftover of ['src.prev', 'src.bad', 'update-backup', 'pnpm-store']) assert.equal(await exists(path.join(root, leftover)), false, leftover)
})

test('依赖没变的更新：node_modules 直接搬给新源码；成功后清理备份', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'native-swap-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await tree({ 'tavern-plugin/node_modules/c/index.js': 'kept', '.dsh-tavern-local.json': '{}', '.native-source.json': JSON.stringify({ revision: 'old', sequence: 1 }) }, path.join(root, 'src'))
  await tree({ '.native-source.json': JSON.stringify({ revision: 'new', sequence: 2 }) }, path.join(root, 'src.next'))
  await mkdir(path.join(root, 'home/.dsh-tavern/profiles/tavern'), { recursive: true })
  await writeFile(path.join(root, 'home/.dsh-tavern/profiles/tavern/package.json'), '{}')
  run(root, 'swap')
  assert.equal(await exists(path.join(root, 'src.prev/tavern-plugin/node_modules')), false, '搬走而不是复制')
  assert.equal(await readFile(path.join(root, 'src/tavern-plugin/node_modules/c/index.js'), 'utf8'), 'kept')
  assert.equal(await exists(path.join(root, 'src/.dsh-tavern-local.json')), true)
  assert.deepEqual(run(root, 'backup').saved, ['home/.dsh-tavern/profiles/tavern/package.json'])
  assert.equal(run(root, 'commit').kind, 'committed')
  for (const leftover of ['src.prev', 'update-backup']) assert.equal(await exists(path.join(root, leftover)), false, leftover)
})

test('endpoints 默认从分发分支的 GitHub raw 读取运行清单', () => {
  const prevCdn = process.env.DSH_TAVERN_CDN_METADATA_URL
  const prevGithub = process.env.DSH_TAVERN_GITHUB_METADATA_URL
  delete process.env.DSH_TAVERN_CDN_METADATA_URL
  delete process.env.DSH_TAVERN_GITHUB_METADATA_URL
  try {
    assert.equal(
      endpoints({ branch: 'main' }).githubMetadataUrl,
      'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/dsh-tavern-runtime.json',
    )
    assert.equal(
      endpoints({ branch: 'stable' }).githubMetadataUrl,
      'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-stable/dsh-tavern-runtime.json',
    )
  } finally {
    if (prevCdn === undefined) delete process.env.DSH_TAVERN_CDN_METADATA_URL
    else process.env.DSH_TAVERN_CDN_METADATA_URL = prevCdn
    if (prevGithub === undefined) delete process.env.DSH_TAVERN_GITHUB_METADATA_URL
    else process.env.DSH_TAVERN_GITHUB_METADATA_URL = prevGithub
  }
})

test('清单主源优先读 GitHub raw，成功时不碰 jsDelivr；失败时回退到 jsDelivr', async () => {
  const sample = (revision, releaseSequence) => ({
    schemaVersion: 2,
    version: '3.4.0',
    revision,
    releaseSequence,
    files: [{ path: 'package.json', sha256: 'a'.repeat(64) }],
  })
  const revNew = '1'.repeat(40)
  const revOld = '2'.repeat(40)

  // 1) GitHub raw 成功：直接采用，不调用 CDN 兜底
  let cdnCalled = 0
  const ok = await readLatestManifest(
    { githubMetadataUrl: 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/dsh-tavern-runtime.json', metadataUrl: 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/dsh-tavern-runtime.json', exact: false },
    {
      fetch: async () => new Response(JSON.stringify(sample(revNew, 1961)), { status: 200 }),
      readCdnManifest: async () => { cdnCalled++; return sample(revOld, 1944) },
    },
  )
  assert.equal(ok.checkSource, 'github-manifest')
  assert.equal(ok.manifest.revision, revNew)
  assert.equal(ok.manifest.releaseSequence, 1961)
  assert.equal(cdnCalled, 0, '主源成功时不请求 jsDelivr')

  // 2) GitHub raw 失败：自动回退到 jsDelivr，标记 checkSource=jsdelivr
  const fallback = await readLatestManifest(
    { githubMetadataUrl: 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/dsh-tavern-runtime.json', metadataUrl: 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/dsh-tavern-runtime.json', exact: false },
    {
      fetch: async () => { throw new Error('timeout') },
      readCdnManifest: async () => { cdnCalled++; return sample(revOld, 1944) },
    },
  )
  assert.equal(fallback.checkSource, 'jsdelivr')
  assert.equal(fallback.manifest.revision, revOld)
  assert.equal(fallback.githubError, 'timeout')
  assert.equal(cdnCalled, 1)

  // 3) 本地测试只覆盖 CDN 地址（githubMetadataUrl 为空）：跳过 GitHub raw
  let githubCalled = 0
  const custom = await readLatestManifest(
    { githubMetadataUrl: '', metadataUrl: 'http://127.0.0.1:9999/manifest.json', exact: true },
    {
      fetch: async () => { githubCalled++; throw new Error('should not be called') },
      readCdnManifest: async () => sample(revNew, 3001),
    },
  )
  assert.equal(custom.checkSource, 'custom')
  assert.equal(custom.manifest.releaseSequence, 3001)
  assert.equal(githubCalled, 0)

  // 4) 两者都失败：错误信息同时包含 GitHub 与备用源原因
  await assert.rejects(
    readLatestManifest(
      { githubMetadataUrl: 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/dsh-tavern-runtime.json', metadataUrl: 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/dsh-tavern-runtime.json', exact: false },
      {
        fetch: async () => new Response('down', { status: 503 }),
        readCdnManifest: async () => { throw new Error('cdn down') },
      },
    ),
    /GitHub 核实失败（HTTP 503）；备用清单检查失败（cdn down）/,
  )
})

test('原生 APK 依赖更新和 profile 安装都关闭 pnpm minimum-release-age 检查', async () => {
  const sourceUpdate = await readFile(TOOL, 'utf8')
  const profileInstall = await readFile(new URL('../bin/profile-installation.mjs', import.meta.url), 'utf8')
  assert.match(sourceUpdate, /minimum_release_age:\s*'0'/)
  assert.match(profileInstall, /'install',\s*'--no-frozen-lockfile',\s*'--prefer-offline',\s*'--config\.minimum-release-age=0'/)
})

test('agyEndpoints 默认指向 fork 仓库 bigmalove/dsh-agy-link 的分发分支', () => {
  const keys = ['DSH_AGY_LINK_REPO', 'DSH_AGY_LINK_BRANCH', 'DSH_AGY_LINK_MANIFEST_URL', 'DSH_AGY_LINK_CDN_MANIFEST_URL', 'DSH_AGY_LINK_ARCHIVE_URL']
  const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]))
  for (const k of keys) delete process.env[k]
  try {
    const urls = agyEndpoints()
    assert.equal(urls.repo, 'bigmalove/dsh-agy-link')
    assert.equal(urls.githubManifestUrl, 'https://raw.githubusercontent.com/bigmalove/dsh-agy-link/runtime-archive-main/dsh-agy-link-manifest.json')
    assert.equal(urls.cdnManifestUrl, 'https://cdn.jsdelivr.net/gh/bigmalove/dsh-agy-link@runtime-archive-main/dsh-agy-link-manifest.json')
    const commit = 'a'.repeat(40)
    assert.deepEqual(urls.archiveUrls({ commit, path: 'dsh-agy-link.tgz' }), [
      `https://cdn.jsdelivr.net/gh/bigmalove/dsh-agy-link@${commit}/dsh-agy-link.tgz`,
      `https://raw.githubusercontent.com/bigmalove/dsh-agy-link/${commit}/dsh-agy-link.tgz`,
    ])
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})

test('readLatestAgyManifest 优先 GitHub raw，失败时自动回退到 jsDelivr', async () => {
  const sample = (revision, releaseSequence) => ({
    schemaVersion: 1,
    name: 'dsh-agy-link',
    repo: 'bigmalove/dsh-agy-link',
    branch: 'main',
    version: '0.6.154',
    revision,
    releaseSequence,
    dependencies: { qrcode: '^1.5.4' },
    archive: { commit: 'b'.repeat(40), path: 'dsh-agy-link.tgz', sha256: 'c'.repeat(64), size: 1234 },
  })
  const revNew = '3'.repeat(40)
  const revOld = '4'.repeat(40)
  const urls = {
    githubManifestUrl: 'https://raw.githubusercontent.com/bigmalove/dsh-agy-link/runtime-archive-main/dsh-agy-link-manifest.json',
    cdnManifestUrl: 'https://cdn.jsdelivr.net/gh/bigmalove/dsh-agy-link@runtime-archive-main/dsh-agy-link-manifest.json',
  }

  let calls = []
  const primary = await readLatestAgyManifest(urls, {
    fetch: async (u) => { calls.push(u); return new Response(JSON.stringify(sample(revNew, 8)), { status: 200 }) },
  })
  assert.equal(primary.checkSource, 'github-manifest')
  assert.equal(primary.manifest.revision, revNew)
  assert.equal(calls.length, 1)

  calls = []
  const fallback = await readLatestAgyManifest(urls, {
    fetch: async (u) => {
      calls.push(u)
      if (u.includes('raw.githubusercontent.com')) throw new Error('network blocked')
      return new Response(JSON.stringify(sample(revOld, 7)), { status: 200 })
    },
  })
  assert.equal(fallback.checkSource, 'jsdelivr')
  assert.equal(fallback.manifest.revision, revOld)
  assert.equal(fallback.githubError, 'network blocked')
  assert.equal(calls.length, 2)
})

test('patchAgyLinkDir 幂等完成 inject 映射、cordis 默认值注入与 ACP 池兜底补丁', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'agy-patch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(path.join(dir, 'dist'), { recursive: true })
  await writeFile(path.join(dir, 'package.json'), JSON.stringify({
    name: 'dsh-agy-link',
    version: '0.6.153',
    dsh: { client: { inject: ['slots', 'locale'], platform: 'web' } },
  }, null, 2))
  await writeFile(path.join(dir, 'cordis.patch.yml'), [
    '- insert:',
    '    - id: agy-link',
    "      name: 'dsh-agy-link'",
    '      config:',
    "        enabled: !!js \"process.env.DSH_AGY_ENABLED ?? 'true'\"",
    '',
  ].join('\n'))
  await writeFile(path.join(dir, 'dist', 'index.js'), 'this.maxProcesses=e.maxProcesses??4,this.maxScopedProcesses=e.maxScopedProcesses??Math.max(4,this.maxProcesses);')

  const first = await patchAgyLinkDir(dir)
  assert.deepEqual(first, { injectRemapped: true, cordisPatched: true, acpPatched: true })
  const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'))
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-locale'])
  const yml = await readFile(path.join(dir, 'cordis.patch.yml'), 'utf8')
  assert.match(yml, /transport: 'cli'/)
  assert.match(yml, /autoCompactOverride: '100%'/)
  const dist = await readFile(path.join(dir, 'dist', 'index.js'), 'utf8')
  assert.match(dist, /DSH_AGY_ACP_MAX_PROCESSES/)

  const second = await patchAgyLinkDir(dir)
  assert.deepEqual(second, { injectRemapped: false, cordisPatched: false, acpPatched: false })
})

test('dsh-agy-link 合并热更新端到端：检查 → 暂存 → 切换 → 安装链接 → 回滚与提交', async (t) => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'native-agy-e2e-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const root = path.join(work, 't')
  const pkgSrc = path.join(work, 'pkg-stage')
  await mkdir(path.join(pkgSrc, 'package', 'dist'), { recursive: true })
  await writeFile(path.join(pkgSrc, 'package', 'package.json'), JSON.stringify({
    name: 'dsh-agy-link',
    version: '0.6.155',
    dependencies: { qrcode: '^1.5.4' },
    dsh: { client: { inject: ['slots', 'locale'], platform: 'web' } },
  }, null, 2))
  await writeFile(path.join(pkgSrc, 'package', 'cordis.patch.yml'), '- insert:\n    - id: agy-link\n      config:\n        enabled: true\n')
  await writeFile(path.join(pkgSrc, 'package', 'dist', 'index.js'), 'export const ver = "0.6.155"\n')
  const tgzPath = path.join(work, 'dsh-agy-link.tgz')
  execFileSync('tar', ['-czf', tgzPath, '-C', pkgSrc, 'package'])
  const tgzBytes = await readFile(tgzPath)
  const tgzSha = createHash('sha256').update(tgzBytes).digest('hex')

  const srcRev = '1'.repeat(40)
  const agyOldRev = '2'.repeat(40)
  const agyNewRev = '5'.repeat(40)
  const tavernManifest = {
    schemaVersion: 2,
    version: '3.5.0',
    revision: srcRev,
    releaseSequence: 10,
    files: [{ path: 'package.json', sha256: 'a'.repeat(64) }],
  }
  const agyManifest = {
    schemaVersion: 1,
    name: 'dsh-agy-link',
    repo: 'bigmalove/dsh-agy-link',
    branch: 'main',
    version: '0.6.155',
    revision: agyNewRev,
    releaseSequence: 2,
    dependencies: { qrcode: '^1.5.4' },
    archive: { commit: '6'.repeat(40), path: 'dsh-agy-link.tgz', sha256: tgzSha, size: tgzBytes.length },
  }

  const server = http.createServer((req, res) => {
    if (req.url === '/tavern.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(tavernManifest))
    } else if (req.url === '/agy.json') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(agyManifest))
    } else if (req.url === '/dsh-agy-link.tgz') {
      res.writeHead(200, { 'content-type': 'application/gzip' })
      res.end(tgzBytes)
    } else {
      res.writeHead(404)
      res.end('not found')
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  // 构造设备根：酒馆已是最新（seq=10），agy-link 是旧版（seq=1，已装 qrcode）
  await tree({ '.native-source.json': JSON.stringify({ revision: srcRev, sequence: 10, version: '3.5.0', branch: 'main' }) }, path.join(root, 'src'))
  const agyDir = path.join(root, 'agy-link')
  await mkdir(path.join(agyDir, 'dist'), { recursive: true })
  await mkdir(path.join(agyDir, 'node_modules', 'qrcode'), { recursive: true })
  await writeFile(path.join(agyDir, 'package.json'), JSON.stringify({ name: 'dsh-agy-link', version: '0.6.153', dependencies: { qrcode: '^1.5.4' } }))
  await writeFile(path.join(agyDir, 'dist', 'index.js'), 'export const ver = "0.6.153"\n')
  await writeFile(path.join(agyDir, 'node_modules', 'qrcode', 'package.json'), JSON.stringify({ name: 'qrcode', version: '1.5.4' }))
  const oldDepsFp = await agyDepsFingerprint(agyDir)
  await writeFile(path.join(agyDir, '.agy-link-source.json'), JSON.stringify({
    repo: 'bigmalove/dsh-agy-link', branch: 'main', revision: agyOldRev, sequence: 1, version: '0.6.153', depsFingerprint: oldDepsFp, from: 'apk',
  }))
  const profileDir = path.join(root, 'home/.dsh-tavern/profiles/tavern')
  await mkdir(path.join(profileDir, 'node_modules'), { recursive: true })
  await writeFile(path.join(profileDir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-tavern',
    dependencies: { 'dsh-agy-link': '0.6.153' },
    dsh: { profile: { bundles: ['dsh-tavern-plugin', 'dsh-agy-link'] } },
    dshTavern: { managedBundles: ['dsh-tavern-plugin', 'dsh-agy-link'] },
  }))

  const env = {
    ...process.env,
    DSH_TAVERN_CDN_METADATA_URL: `${baseUrl}/tavern.json`,
    DSH_NATIVE_APK_FEED: `${baseUrl}/missing-apk.json`,
    DSH_AGY_LINK_MANIFEST_URL: `${baseUrl}/agy.json`,
    DSH_AGY_LINK_ARCHIVE_URL: `${baseUrl}/dsh-agy-link.tgz`,
  }
  const runWithEnv = async (...args) => {
    const { stdout } = await execFileAsync(process.execPath, [TOOL, ...args, '--root', root], { encoding: 'utf8', env })
    return JSON.parse(stdout.trim().split('\n').filter(line => line.startsWith('RESULT ')).pop().slice(7))
  }

  // 1) check：酒馆 up-to-date，agyLink available 且依赖无变化
  const checked = await runWithEnv('check', '--with-agy')
  assert.equal(checked.source, 'up-to-date')
  assert.equal(checked.agyLink.status, 'available')
  assert.equal(checked.agyLink.latest.version, '0.6.155')
  assert.equal(checked.agyLink.deps, false)

  // 2) stage：只下载并解压 agy-link.next，自动跑移动端 patch
  const staged = await runWithEnv('stage', '--with-agy')
  assert.equal(staged.kind, 'staged')
  assert.equal(staged.sourceStaged, false)
  assert.equal(staged.agyStaged, true)
  assert.equal(staged.agyDeps, false)
  const stagedPkg = JSON.parse(await readFile(path.join(root, 'agy-link.next/package.json'), 'utf8'))
  assert.deepEqual(stagedPkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-slots', '@deepseek-ai/dsh-client-locale'])

  // 3) swap → backup → install --agy → 验证链接与回滚
  assert.equal((await runWithEnv('swap')).kind, 'swapped')
  assert.equal((await runWithEnv('backup')).kind, 'backed-up')
  assert.equal((await runWithEnv('install', '--agy')).kind, 'installed')
  assert.equal(await readFile(path.join(root, 'agy-link/dist/index.js'), 'utf8'), 'export const ver = "0.6.155"\n')
  assert.equal(await exists(path.join(root, 'agy-link/node_modules/qrcode/package.json')), true, '原有 qrcode 依赖被直接沿用')
  const linkInfo = await lstat(path.join(profileDir, 'node_modules/dsh-agy-link'))
  assert.equal(linkInfo.isSymbolicLink(), true)
  assert.equal((await readlink(path.join(profileDir, 'node_modules/dsh-agy-link'))).replaceAll('\\', '/'), '../../../../../agy-link')
  const updatedProfilePkg = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  assert.equal(updatedProfilePkg.dependencies['dsh-agy-link'], 'link:../../../../agy-link')
  assert.equal(updatedProfilePkg.dshTavern.managedBundles.includes('dsh-agy-link'), false, '自动清理旧版误写入的 managedBundles')

  // 4) rollback 还原到 0.6.153
  const back = await runWithEnv('rollback')
  assert.equal(back.kind, 'rolled-back')
  assert.equal(back.agySource.version, '0.6.153')
  assert.equal(await readFile(path.join(root, 'agy-link/dist/index.js'), 'utf8'), 'export const ver = "0.6.153"\n')
  assert.equal(await exists(path.join(root, 'agy-link/node_modules/qrcode/package.json')), true, '回滚后依赖一并归位')

  // 5) 再走一次并 commit：清理 prev 与 backup
  assert.equal((await runWithEnv('stage', '--with-agy')).agyStaged, true)
  assert.equal((await runWithEnv('swap')).kind, 'swapped')
  assert.equal((await runWithEnv('backup')).kind, 'backed-up')
  assert.equal((await runWithEnv('install', '--agy')).kind, 'installed')
  assert.equal((await runWithEnv('commit')).kind, 'committed')
  assert.equal(await exists(path.join(root, 'agy-link.prev')), false)
  assert.equal(await exists(path.join(root, 'update-backup')), false)
  const finalCheck = await runWithEnv('check', '--with-agy')
  assert.equal(finalCheck.agyLink.status, 'up-to-date')
})

test('extractTarGz 拒绝路径穿越条目', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tar-traversal-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  // 手工构造含 ../evil.txt 的合法 tar 头并 gzip
  const { gzipSync } = await import('node:zlib')
  const header = Buffer.alloc(512, 0)
  header.write('../evil.txt', 0, 'utf8')
  header.write('0000644\0', 100, 'utf8')
  header.write('0000000\0', 108, 'utf8')
  header.write('0000000\0', 116, 'utf8')
  header.write('00000000004\0', 124, 'utf8')
  header.write('00000000000\0', 136, 'utf8')
  header.write('        ', 148, 'utf8')
  header[156] = '0'.charCodeAt(0)
  const payload = Buffer.alloc(512, 0)
  payload.write('boom', 0, 'utf8')
  const tarBuf = Buffer.concat([header, payload, Buffer.alloc(1024, 0)])
  await assert.rejects(extractTarGz(gzipSync(tarBuf), dir), /非法路径/)
})

test('dsh-agy-link 安装链接在 DSH_AGY_ENABLED=false 时不启用 profile bundle', async (t) => {
  const work = await mkdtemp(path.join(os.tmpdir(), 'native-agy-disabled-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const root = path.join(work, 't')
  const agyDir = path.join(root, 'agy-link')
  const profileDir = path.join(root, 'home/.dsh-tavern/profiles/tavern')
  await mkdir(path.join(agyDir, 'dist'), { recursive: true })
  await mkdir(profileDir, { recursive: true })
  await writeFile(path.join(agyDir, 'package.json'), JSON.stringify({ name: 'dsh-agy-link', version: '0.6.155' }))
  await writeFile(path.join(agyDir, 'dist', 'index.js'), 'export const ver = "0.6.155"\n')
  await writeFile(path.join(profileDir, 'package.json'), JSON.stringify({
    name: 'dsh-profile-tavern',
    dependencies: { 'dsh-agy-link': 'link:../../../../agy-link' },
    dsh: { profile: { bundles: ['dsh-tavern-plugin', 'dsh-agy-link'] } },
    dshTavern: { managedBundles: ['dsh-tavern-plugin'] },
  }))

  const { stdout } = await execFileAsync(process.execPath, [TOOL, 'install', '--root', root, '--agy'], {
    env: { ...process.env, DSH_AGY_ENABLED: 'false' },
  })
  const line = stdout.trim().split('\n').reverse().find(l => l.startsWith('RESULT '))
  assert.ok(line, stdout)
  assert.equal(JSON.parse(line.slice(7)).kind, 'installed')
  const pkg = JSON.parse(await readFile(path.join(profileDir, 'package.json'), 'utf8'))
  assert.equal(pkg.dependencies['dsh-agy-link'], 'link:../../../../agy-link')
  assert.equal(pkg.dsh.profile.bundles.includes('dsh-agy-link'), false, 'DSH_AGY_ENABLED=false 时应从 bundles 移除 dsh-agy-link')
})

test('readLatestManifest 支持 updateSource=github（不回退 CDN）与 updateSource=cdn（跳过 GitHub raw）', async () => {
  const rev = '7'.repeat(40)
  const manifest = { schemaVersion: 2, version: '3.7.0', revision: rev, releaseSequence: 12, files: [{ path: 'package.json', sha256: 'a'.repeat(64) }] }
  const urls = {
    githubMetadataUrl: 'https://raw.githubusercontent.com/flizzywine/dsh-tavern/runtime-archive-main/dsh-tavern-runtime.json',
    metadataUrl: 'https://cdn.jsdelivr.net/gh/flizzywine/dsh-tavern@runtime-archive-main/dsh-tavern-runtime.json',
    exact: false,
  }
  let cdnCalled = false
  await assert.rejects(readLatestManifest(urls, {
    updateSource: 'github',
    fetch: async () => { throw new Error('blocked') },
    readCdnManifest: async () => { cdnCalled = true; return manifest },
  }), /GitHub 直连核实失败/)
  assert.equal(cdnCalled, false)

  let githubCalled = false
  const cdnOnly = await readLatestManifest(urls, {
    updateSource: 'cdn',
    fetch: async () => { githubCalled = true; return Response.json(manifest) },
    readCdnManifest: async () => manifest,
  })
  assert.equal(githubCalled, false)
  assert.equal(cdnOnly.checkSource, 'jsdelivr')
})
