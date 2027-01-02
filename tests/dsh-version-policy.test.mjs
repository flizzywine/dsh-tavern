import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { adaptedDshVersion, minDshVersion, assertCompatibleDshVersion, desktopReleasesUrl, dshaReleasesUrl, assertCompatibleNodeVersion, hostNodeVersion, hostLinePackages, minimumNodeVersion } from '../bin/dsh-compatibility.mjs'
import { classifyDshVersion, compareDshVersions } from '../tavern-plugin/lib/domain/host-compatibility.js'

const supportedPreviews = ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2']
const root = fileURLToPath(new URL('..', import.meta.url))
const unix = await readFile(new URL('../install.sh', import.meta.url), 'utf8')

test('宿主按支持范围放行，范围外拦截；CLI 独立运行时仍精确匹配', () => {
  for (const host of ['desktop', 'next', 'android']) {
    for (const version of [minDshVersion, adaptedDshVersion, '0.2.1-rc.3', '0.2.2']) assert.doesNotThrow(() => assertCompatibleDshVersion(version, host, '24.9.0'), version)
    for (const version of ['0.2.3-alpha.4', '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0', ...supportedPreviews]) assert.doesNotThrow(() => assertCompatibleDshVersion(version, host, '24.22.3'), version)
    for (const version of ['0.1.5-rc.2', '0.4.0-alpha.0', '0.4.0-alpha.3', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.3', '0.5.0-alpha.1', '0.5.0', '99.0.0']) {
      assert.throws(() => assertCompatibleDshVersion(version, host), error => {
        assert.match(error.message, version.startsWith('0.1.') ? /已停止安装，现有酒馆、存档和宿主都没有改动[^]*要用这个版本[^]*改装稳定版/ : /不在支持范围内；已停止安装/)
        assert.ok(error.message.includes('0.2.0-rc.2 ≤ 版本 < 0.4.0，预览版 ' + supportedPreviews.join('、')), error.message)
        assert.ok(error.message.includes(host === 'android' ? dshaReleasesUrl : desktopReleasesUrl), error.message)
        return true
      })
    }
  }
  assert.equal(adaptedDshVersion, '0.2.2-rc.5')
  assert.doesNotThrow(() => assertCompatibleDshVersion(adaptedDshVersion, 'cli', minimumNodeVersion(adaptedDshVersion)))
  for (const version of ['', '0.2.0', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2', '99.0.0']) assert.throws(() => assertCompatibleDshVersion(version, 'cli', minimumNodeVersion(adaptedDshVersion)), /DSH_TAVERN_REINSTALL_RUNTIME/)
})

test('范围下限含预发布、上限按版本线；黑名单与读不出版本拦截', () => {
  const policy = { minDshVersion: '0.2.0-rc.2', belowDshVersion: '0.3.0', blockedDshVersions: ['0.2.1-rc.4'] }
  const rows = { '0.2.0-rc.1': 'blocked', '0.2.0-rc.2': 'allowed', '0.2.0': 'allowed', '0.2.1-rc.10': 'allowed', '0.2.1-rc.4': 'blocked',
    '0.2.99': 'allowed', '0.3.0-rc.1': 'blocked', '0.3.0': 'blocked', '': 'blocked', 'dsh': 'blocked' }
  for (const [version, status] of Object.entries(rows)) assert.equal(classifyDshVersion(version, policy).status, status, version)
  assert.match(classifyDshVersion('0.2.1-rc.4', policy).reason, /已知与酒馆不兼容/)
  assert.ok(compareDshVersions('0.2.1-rc.10', '0.2.1-rc.9') > 0)
  assert.ok(compareDshVersions('0.2.1-rc.1', '0.2.1') < 0)
})

function cleanCheckEnv(overrides = {}) {
  const env = { ...process.env }
  delete env.DSH_DESKTOP_APP_EXECUTABLE
  delete env.DSH_DESKTOP_NODE_EXECUTABLE
  return { ...env, ...overrides }
}

test('安装脚本以 --check 执行检查：范围内退出码 0，范围外非 0', async t => {
  const script = fileURLToPath(new URL('../bin/dsh-compatibility.mjs', import.meta.url))
  const ok = spawnSync(process.execPath, [script, '--check', 'android', 'dsh 0.2.0-rc.2'], { encoding: 'utf8', env: cleanCheckEnv() })
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(ok.stdout, /在支持范围内/)
  if (process.platform !== 'win32') {
    const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const directory = await mkdtemp(`${tmpdir()}/tavern-check-030-`)
    t.after(() => rm(directory, { recursive: true, force: true }))
    const executable = `${directory}/desktop node`
    await writeFile(executable, "#!/bin/sh\nprintf 'v24.22.3\\n'\n", { mode: 0o755 })
    for (const dshVer of ['0.3.0-alpha.1', ...supportedPreviews]) {
      const ok030 = spawnSync(process.execPath, [script, '--check', 'desktop', `dsh ${dshVer}`], {
        encoding: 'utf8',
        env: cleanCheckEnv({ DSH_DESKTOP_NODE_EXECUTABLE: executable }),
      })
      assert.equal(ok030.status, 0, ok030.stderr)
      assert.match(ok030.stdout, /在支持范围内/)
    }
  } else {
    for (const dshVer of ['0.3.0-alpha.1', ...supportedPreviews]) {
      let nodeSupported = false
      try {
        assertCompatibleNodeVersion(dshVer, process.versions.node)
        nodeSupported = true
      } catch {}
      const res030 = spawnSync(process.execPath, [script, '--check', 'desktop', `dsh ${dshVer}`], {
        encoding: 'utf8',
        env: cleanCheckEnv({ DSH_DESKTOP_NODE_EXECUTABLE: process.execPath }),
      })
      if (nodeSupported) {
        assert.equal(res030.status, 0, res030.stderr)
        assert.match(res030.stdout, /在支持范围内/)
      } else {
        assert.notEqual(res030.status, 0)
        assert.match(res030.stderr, /需要 Node\.js 24\.22\.3/)
      }
    }
  }
  assert.notEqual(spawnSync(process.execPath, [script, '--check', 'desktop', 'dsh 0.4.0-alpha.3'], { encoding: 'utf8', env: cleanCheckEnv() }).status, 0)
  assert.notEqual(spawnSync(process.execPath, [script, '--check', 'desktop', 'dsh 0.4.1-alpha.3'], { encoding: 'utf8', env: cleanCheckEnv() }).status, 0)
  assert.notEqual(spawnSync(process.execPath, [script, '--check', 'desktop', 'dsh 0.5.0-alpha.1'], { encoding: 'utf8', env: cleanCheckEnv() }).status, 0)
  assert.notEqual(spawnSync(process.execPath, [script, '--check', 'desktop', 'dsh 0.5.0'], { encoding: 'utf8', env: cleanCheckEnv() }).status, 0)
})

test('Unix 工具准备只处理 pnpm，不提前复用或更换 DSH', { skip: process.platform === 'win32' }, async t => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const shimDir = await mkdtemp(`${tmpdir()}/tavern-unix-prep-node-`)
  t.after(() => rm(shimDir, { recursive: true, force: true }))
  const requiredNode = minimumNodeVersion(adaptedDshVersion)
  await writeFile(
    `${shimDir}/node`,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then printf 'v%s\\n' '${requiredNode}'; exit 0; fi\nexec "${process.execPath}" "$@"\n`,
    { mode: 0o755 },
  )
  const start = unix.indexOf('# Read the downloaded release')
  const end = unix.indexOf('\n# Validate the downloaded release', start)
  assert.ok(start >= 0 && end > start)
  const block = unix.slice(start, end)
  // Run the real shell branch while replacing all installation/filesystem effects.
  const mocks = `
command() {
  case "$2" in
    dsh) test "$HAS_DSH" = 1 ;;
    pnpm) test "$HAS_PNPM" = 1 ;;
    *) return 1 ;;
  esac
}
run_install() { shift 2; "$@"; }
assert_installation_active() { :; }
dsh() { node "\${SOURCE_DIR}/bin/dsh-compatibility.mjs" --version; }
pnpm() {
  if [ "$HAS_PNPM" = 1 ]; then printf '%s\n' "$MOCK_PNPM_VERSION"; else return 127; fi
}
mkdir() { :; }
npm() { printf 'INSTALL:%s\\n' "$*"; HAS_DSH=1; HAS_PNPM=1; }
fail() { printf 'FAIL:%s\\n' "$1"; exit 1; }
`
  for (const row of [
    { host: 'cli', dsh: '0', pnpm: '0', packages: ['pnpm@11.25.0'] },
    { host: 'cli', dsh: '0', pnpm: '1', packages: [] },
    { host: 'cli', dsh: '1', pnpm: '0', packages: ['pnpm@11.25.0'] },
    { host: 'cli', dsh: '1', pnpm: '1', pnpmVersion: '12.3.4', packages: ['pnpm@11.25.0'] },
    { host: 'cli', dsh: '1', pnpm: '1', packages: [] },
    { host: 'desktop', dsh: '1', pnpm: '1', packages: [] }
  ]) {
    const result = spawnSync('sh', ['-ec', mocks + block], { encoding: 'utf8', env: {
      ...process.env, PATH: `${shimDir}:${process.env.PATH || ''}`, SOURCE_DIR: root, RUNTIME_ROOT: '/unused-mocked-runtime',
      INSTALL_HOST: row.host, HAS_DSH: row.dsh, HAS_PNPM: row.pnpm,
      PNPM_VERSION: '11.25.0', MOCK_PNPM_VERSION: row.pnpmVersion || '11.25.0'
    } })
    assert.equal(result.status, 0, result.stderr + result.stdout)
    const installed = result.stdout.split('\n').filter(line => line.startsWith('INSTALL:'))
    assert.deepEqual(installed, row.packages.length ? ['INSTALL:install --global --prefix /unused-mocked-runtime ' + row.packages.join(' ')] : [])
  }
})

test('宿主没有补丁要改的字号代码时跳过（返回 null），不让整个安装回滚', async t => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { patchThemeFontLimit } = await import('../bin/theme-font-limit.mjs')
  const directory = await mkdtemp(`${tmpdir()}/tavern-theme-untested-`)
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(`${directory}/package.json`, JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-theme', version: '0.2.0' }))
  assert.equal(patchThemeFontLimit(directory), null)
})


test('所有酒馆宿主按 DSH 版本线校验 Node 要求（0.2.2 与 CLI 要求 24.9+，0.2.3+/0.3.0+ 要求 ^24.22.3 || >=26.13.1）', () => {
  const hosts = { desktop: minDshVersion, next: '0.2.2-rc.1', android: '0.2.1-rc.5', cli: adaptedDshVersion }
  for (const [host, dsh] of Object.entries(hosts)) {
    for (const node of ['22.22.2', '24.8.9']) {
      assert.throws(() => assertCompatibleDshVersion(dsh, host, node), /需要 Node.js 24\.9\.0[^]*当前宿主 Node.js/)
    }
    for (const node of ['24.9.0', '24.21.0', '25.0.0']) {
      assert.doesNotThrow(() => assertCompatibleDshVersion(dsh, host, node))
    }
  }
  for (const dsh of ['0.2.3-alpha.1', '0.2.3-alpha.3', '0.2.3-alpha.4', '0.2.3', '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0-rc.2', '0.3.0', ...supportedPreviews]) {
    assert.equal(minimumNodeVersion(dsh), '24.22.3')
    for (const node of ['22.22.2', '24.9.0', '24.21.0', '24.22.2', '25.0.0', '25.9.0', '26.0.0', '26.13.0']) {
      assert.throws(
        () => assertCompatibleDshVersion(dsh, 'desktop', node),
        /需要 Node\.js 24\.22\.3 ≤ 版本 < 25\.0\.0 或 ≥ 26\.13\.1（\^24\.22\.3 \|\| >=26\.13\.1）[^]*当前宿主 Node\.js/,
        `${dsh} must reject Node ${node}`,
      )
    }
    for (const node of ['24.22.3', '24.99.0', '26.13.1', '26.99.0', '27.0.0']) {
      assert.doesNotThrow(() => assertCompatibleDshVersion(dsh, 'desktop', node), `${dsh} must allow Node ${node}`)
    }
  }
  assert.throws(() => assertCompatibleNodeVersion(adaptedDshVersion, '22.18.0'), /24\.9\.0/)
  assert.throws(() => assertCompatibleNodeVersion('0.3.0-rc.2', '22.18.0'), /24\.22\.3/)
  assert.throws(() => assertCompatibleNodeVersion('0.2.2-rc.1', ''), /当前宿主 Node.js 未知/)
})

test('hostLinePackages 按宿主版本线选择侧栏与移动端版本与补丁（0.2.0 / 0.2.2 / 0.2.3 / 0.3 / 0.4）', async () => {
  assert.deepEqual(hostLinePackages('0.2.0-rc.2')['dsh-better-sidebar'], {
    version: '0.26.0',
    patch: 'patches/dsh-better-sidebar@0.26.0.patch',
  })
  assert.deepEqual(hostLinePackages('0.2.1-rc.5'), {})
  assert.deepEqual(hostLinePackages('0.2.1'), {})
  assert.equal(hostLinePackages('0.2.2-rc.1')['dsh-better-sidebar'], undefined)
  for (const dsh of ['0.2.2-rc.2', '0.2.2-rc.5', '0.2.2']) {
    assert.deepEqual(hostLinePackages(dsh)['dsh-better-sidebar'], {
      version: '0.33.0',
      minDshVersion: '0.2.2-rc.2',
      patch: 'patches/dsh-better-sidebar@0.33.0.patch',
    }, dsh)
  }
  for (const dsh of ['0.2.3-alpha.1', '0.2.3-alpha.2']) {
    assert.equal(hostLinePackages(dsh)['dsh-better-sidebar'], undefined, dsh)
  }
  for (const dsh of ['0.2.3-alpha.3', '0.2.3-alpha.4', '0.2.3']) {
    assert.deepEqual(hostLinePackages(dsh), {
      'dsh-better-sidebar': {
        version: '0.34.0-alpha.3',
        minDshVersion: '0.2.3-alpha.3',
        patch: 'patches/dsh-better-sidebar@0.34.0-alpha.3.patch',
      },
    }, dsh)
  }
  assert.deepEqual(hostLinePackages('0.3.0-alpha.0'), {})
  assert.deepEqual(hostLinePackages('0.3.0-alpha.1'), {})
  for (const dsh of ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0', '0.3.1-rc.1', '0.3.1', '0.3.99']) {
    assert.deepEqual(hostLinePackages(dsh), {
      'dsh-better-sidebar': {
        version: '0.35.1',
        minDshVersion: '0.3.0-rc.1',
        patch: 'patches/dsh-better-sidebar@0.35.1.patch',
      },
    }, dsh)
  }
  for (const dsh of ['0.4.0-alpha.0', '0.4.0-alpha.3', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.3', '0.4.1']) assert.deepEqual(hostLinePackages(dsh), {})
  for (const dsh of supportedPreviews) {
    assert.deepEqual(hostLinePackages(dsh), {
      'dsh-better-sidebar': {
        version: '0.36.0',
        minDshVersion: '0.4.0-alpha.1',
        patch: 'patches/dsh-better-sidebar@0.36.0.patch',
      },
    }, dsh)
  }
  const compatibility = JSON.parse(await readFile(new URL('../config/dsh-compatibility.json', import.meta.url), 'utf8'))
  assert.equal(compatibility.recommendedDesktopVersion, '0.2.2-rc.5')
  assert.equal(compatibility.belowDshVersion, '0.4.0')
  assert.deepEqual(compatibility.previewDshVersions, supportedPreviews)
  assert.ok(compatibility.hostLinePackages['0.3'])
  assert.equal(compatibility.hostLinePackages['0.3.0'], undefined)
  assert.ok(compatibility.hostLinePackages['0.4'])
  assert.equal(compatibility.hostLinePackages['0.4.0'], undefined)
  for (const linePackages of Object.values(compatibility.hostLinePackages || {})) {
    for (const pin of Object.values(linePackages)) {
      if (!pin.patch) continue
      const patchUrl = new URL(`../${pin.patch}`, import.meta.url)
      assert.equal(existsSync(patchUrl), true, `${pin.patch} must exist`)
      const text = await readFile(patchUrl, 'utf8')
      assert.match(text, /^diff --git a\//m, `${pin.patch} must be a clean unified diff`)
    }
  }
  const alpha3Patch = await readFile(new URL('../patches/dsh-better-sidebar@0.34.0-alpha.3.patch', import.meta.url), 'utf8')
  assert.equal(alpha3Patch.includes('\r\n'), false, '0.34.0-alpha.3.patch must use LF line endings')
  assert.match(alpha3Patch, /^diff --git a\/lib\/index\.js b\/lib\/index\.js$/m)
  assert.ok(alpha3Patch.includes('keepMounted: descriptor.keepMounted !== false'))
  assert.ok(alpha3Patch.includes('keepMounted: false'))
  const sidebar0351Patch = await readFile(new URL('../patches/dsh-better-sidebar@0.35.1.patch', import.meta.url), 'utf8')
  assert.equal(sidebar0351Patch.includes('\r\n'), false, '0.35.1.patch must use LF line endings')
  assert.match(sidebar0351Patch, /^diff --git a\/lib\/client\.js b\/lib\/client\.js$/m)
  assert.ok(sidebar0351Patch.includes('keepMounted: descriptor.keepMounted !== false'))
  assert.ok(sidebar0351Patch.includes('keepMounted: false'))
  const sidebar0360Patch = await readFile(new URL('../patches/dsh-better-sidebar@0.36.0.patch', import.meta.url), 'utf8')
  assert.equal(sidebar0360Patch.includes('\r\n'), false, '0.36.0.patch must use LF line endings')
  assert.match(sidebar0360Patch, /^diff --git a\/lib\/client\.js b\/lib\/client\.js$/m)
  assert.ok(sidebar0360Patch.includes('keepMounted: descriptor.keepMounted !== false'))
  assert.ok(sidebar0360Patch.includes('keepMounted: false'))
  assert.ok(sidebar0360Patch.includes('defaultEnvironmentId'))
  assert.equal(existsSync(new URL('../patches/dsh-better-sidebar@0.34.0.patch', import.meta.url)), false)
  assert.equal(existsSync(new URL('../patches/dsh-better-sidebar@0.34.0-alpha.4.patch', import.meta.url)), false)
  assert.equal(existsSync(new URL('../patches/dsh-web-mobile@3.1.0.patch', import.meta.url)), false)
  assert.equal(existsSync(new URL('../patches/dsh-web-mobile@3.4.0-alpha.1.patch', import.meta.url)), false)
  assert.equal(existsSync(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url)), true)
  const localMobileClient = await readFile(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url), 'utf8')
  assert.equal(localMobileClient.includes('installSessionMenuDelete'), false)
  assert.ok(localMobileClient.includes('[class*="_menu"][role="menu"]:has(> [class*="_groups"] > [role="menuitemradio"])'))
  assert.ok(localMobileClient.includes('function openDrawerAnimated(ctx)'))
  assert.equal(existsSync(new URL('../patches/dsh-better-sidebar@0.32.1.patch', import.meta.url)), false)
})

test('子包 peerDependencies 兼容 DSH 0.2.3-alpha.4（cordis 4.2 / schemastery 3.20 / react 19）', async () => {
  const expected = {
    'tavern-plugin/packages/dsh-asset-library/package.json': {
      '@deepseek-ai/cordis': '>=4.0.1 <5',
      '@deepseek-ai/schemastery': '>=3.18.0 <4',
    },
    'tavern-plugin/packages/dsh-dream-skin/package.json': {
      '@deepseek-ai/cordis': '>=4.0.1 <5',
      react: '>=18.2.0',
    },
    'tavern-plugin/packages/dsh-tavern-tts/package.json': {
      '@deepseek-ai/cordis': '>=4.0.1 <5',
      '@deepseek-ai/schemastery': '>=3.18.0 <4',
      react: '>=18.2.0',
    },
    'tavern-plugin/packages/dsh-tavern-remote/package.json': {
      '@deepseek-ai/cordis': '>=4.0.1 <5',
    },
    'tavern-plugin/packages/dsh-web-mobile/package.json': {
      '@deepseek-ai/cordis': '^4.1.0',
      '@deepseek-ai/dsh-client-ui-conversation': '>=0.2.2-rc.1 <0.4.0-0 || 0.4.0-alpha.1 || 0.4.0-alpha.2 || 0.4.0-rc.1 || 0.4.0-rc.2 || 0.4.1-alpha.1 || 0.4.1-alpha.2',
      react: '>=18.2.0',
    },
  }
  for (const [relPath, peers] of Object.entries(expected)) {
    const manifest = JSON.parse(await readFile(new URL(`../${relPath}`, import.meta.url), 'utf8'))
    for (const [pkg, range] of Object.entries(peers)) {
      assert.equal(manifest.peerDependencies?.[pkg], range, `${relPath} peer ${pkg}`)
    }
  }
})

function parseRangeCore(version) {
  const match = String(version || '').trim().match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/)
  return match && { major: Number(match[1]), minor: match[2] === undefined ? 0 : Number(match[2]), patch: match[3] === undefined ? 0 : Number(match[3]), pre: match[4] || '' }
}

function compareRangeTarget(version, rawTarget) {
  const parsed = parseRangeCore(rawTarget)
  if (!parsed) throw new Error(`Unsupported range target: ${rawTarget}`)
  const normalized = `${parsed.major}.${parsed.minor}.${parsed.patch}${parsed.pre ? `-${parsed.pre}` : ''}`
  return compareDshVersions(version, normalized)
}

function satisfiesComparator(version, token) {
  if (token === '*' || token === '') return true
  if (token.startsWith('^')) {
    const parsed = parseRangeCore(token.slice(1))
    if (!parsed) throw new Error(`Unsupported caret range: ${token}`)
    const lower = `${parsed.major}.${parsed.minor}.${parsed.patch}${parsed.pre ? `-${parsed.pre}` : ''}`
    const upper = parsed.major > 0 ? `${parsed.major + 1}.0.0-0`
      : parsed.minor > 0 ? `0.${parsed.minor + 1}.0-0`
      : `0.0.${parsed.patch + 1}-0`
    return compareDshVersions(version, lower) >= 0 && compareDshVersions(version, upper) < 0
  }
  for (const [prefix, match] of [['>=', c => c >= 0], ['<=', c => c <= 0], ['>', c => c > 0], ['<', c => c < 0], ['=', c => c === 0]]) {
    if (token.startsWith(prefix)) return match(compareRangeTarget(version, token.slice(prefix.length)))
  }
  return compareRangeTarget(version, token) === 0
}

function satisfiesDshRange(version, range) {
  return String(range || '').split('||').some(clause => {
    const tokens = clause.trim().split(/\s+/).filter(Boolean)
    return tokens.length > 0 && tokens.every(token => satisfiesComparator(version, token))
  })
}

test('酒馆及子包清单兼容 DSH 0.3.x 和明确支持的 0.4 预览版', async () => {
  const manifests = [
    'tavern-plugin/package.json',
    'tavern-plugin/packages/dsh-tavern-remote/package.json',
    'tavern-plugin/packages/dsh-dream-skin/package.json',
    'tavern-plugin/packages/dsh-asset-library/package.json',
    'tavern-plugin/packages/dsh-tavern-tts/package.json',
    'tavern-plugin/packages/dsh-web-mobile/package.json',
    'tavern-plugin/packages/dsh-tavern-image-bundled/package.json',
  ]
  for (const relPath of manifests) {
    const manifest = JSON.parse(await readFile(new URL(`../${relPath}`, import.meta.url), 'utf8'))
    const dshRanges = [
      ...Object.entries(manifest.peerDependencies || {}),
      ...Object.entries(manifest.dependencies || {}),
    ].filter(([name]) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-'))
    for (const [name, range] of dshRanges) {
      for (const okVer of ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.1', ...supportedPreviews]) {
        assert.equal(satisfiesDshRange(okVer, range), true, `${relPath} ${name}@${range} must allow ${okVer}`)
      }
      if (range !== '*') {
        for (const unsupported of ['0.4.0-alpha.0', '0.4.0-alpha.3', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.3']) assert.equal(satisfiesDshRange(unsupported, range), false, relPath + ': ' + unsupported)
        assert.equal(satisfiesDshRange('0.5.0-alpha.1', range), false, `${relPath} ${name}@${range} must reject 0.5.0-alpha.1`)
        assert.equal(satisfiesDshRange('0.5.0', range), false, `${relPath} ${name}@${range} must reject 0.5.0`)
      }
    }
    if (dshRanges.length > 0) {
      assert.ok(dshRanges.some(([, range]) => !satisfiesDshRange('0.5.0-alpha.1', range)), `${relPath} must reject 0.5.0-alpha.1`)
    }
    if (manifest.dsh?.compatibility?.dsh) {
      const range = manifest.dsh.compatibility.dsh
      for (const unsupported of ['0.4.0-alpha.0', '0.4.0-alpha.3', '0.4.0-rc.3', '0.4.0', '0.4.1-alpha.3']) assert.equal(satisfiesDshRange(unsupported, range), false, relPath + ': ' + unsupported)
      for (const okVer of ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.1', ...supportedPreviews]) {
        assert.equal(satisfiesDshRange(okVer, range), true, `${relPath} dsh.compatibility.dsh must allow ${okVer}`)
      }
      assert.equal(satisfiesDshRange('0.5.0-alpha.1', range), false, `${relPath} dsh.compatibility.dsh must reject 0.5.0-alpha.1`)
      assert.equal(satisfiesDshRange('0.5.0', range), false, `${relPath} dsh.compatibility.dsh must reject 0.5.0`)
    }
  }
})

test('Node 探测使用桌面端指定的运行时，其余宿主使用 PATH 中的 node', () => {
  const env = { DSH_DESKTOP_NODE_EXECUTABLE: '/desktop/node', DSH_DESKTOP_APP_EXECUTABLE: '/desktop/app' }
  const run = (expected, version) => (command, args, options) => {
    assert.equal(command, expected)
    assert.deepEqual(args, ['--version'])
    if (expected !== 'node') assert.equal(options.env.ELECTRON_RUN_AS_NODE, '1')
    return { status: 0, stdout: version }
  }
  assert.equal(hostNodeVersion('desktop', { env, run: run('/desktop/node', 'v24.21.0\n') }), '24.21.0')
  for (const host of ['cli', 'android']) {
    assert.equal(hostNodeVersion(host, { env, run: run('node', 'v22.22.2\n') }), '22.22.2')
  }
  assert.throws(() => hostNodeVersion('desktop', { env, run: () => ({ status: 1, stderr: 'missing runtime' }) }), /无法读取宿主 Node.js/)
})


test('--check 根据指定桌面 Node 退出，不被启动检查的 Node 版本干扰', { skip: process.platform === 'win32' }, async t => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const directory = await mkdtemp(`${tmpdir()}/tavern-node-check-`)
  t.after(() => rm(directory, { recursive: true, force: true }))
  const executable = `${directory}/desktop node`
  const script = fileURLToPath(new URL('../bin/dsh-compatibility.mjs', import.meta.url))
  for (const [nodeVersion, status] of [['22.22.2', 1], ['24.8.9', 1], ['24.9.0', 0], ['24.21.0', 0]]) {
    await writeFile(executable, `#!/bin/sh\nprintf 'v${nodeVersion}\\n'\n`, { mode: 0o755 })
    const result = spawnSync(process.execPath, [script, '--check', 'desktop', '0.2.2-rc.1'], {
      env: cleanCheckEnv({ DSH_DESKTOP_NODE_EXECUTABLE: executable }), encoding: 'utf8'
    })
    assert.equal(result.status, status, result.stderr)
    if (status) {
      assert.match(result.stderr, /需要 Node.js 24\.9\.0/)
      assert.ok(result.stderr.includes(nodeVersion))
      assert.equal(result.stdout, '')
    } else assert.match(result.stdout, /在支持范围内/)
  }
  for (const [nodeVersion, status] of [['24.21.0', 1], ['24.22.2', 1], ['24.22.3', 0], ['25.0.0', 1], ['26.13.0', 1], ['26.13.1', 0]]) {
    await writeFile(executable, `#!/bin/sh\nprintf 'v${nodeVersion}\\n'\n`, { mode: 0o755 })
    const result = spawnSync(process.execPath, [script, '--check', 'desktop', '0.3.0-alpha.1'], {
      env: cleanCheckEnv({ DSH_DESKTOP_NODE_EXECUTABLE: executable }), encoding: 'utf8'
    })
    assert.equal(result.status, status, `${nodeVersion}: ${result.stderr}`)
    if (status) {
      assert.match(result.stderr, /需要 Node\.js 24\.22\.3/)
      assert.ok(result.stderr.includes(nodeVersion))
      assert.equal(result.stdout, '')
    } else assert.match(result.stdout, /在支持范围内/)
  }
})
