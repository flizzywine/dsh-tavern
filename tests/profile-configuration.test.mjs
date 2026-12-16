import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { parseDocument } from 'yaml'

import { mergeProfileManifest, migrateLegacyProfilePatch, prepareProfileWorkspace } from '../bin/profile-configuration.mjs'
import { prepareProfileConfiguration } from '../bin/profile-installation.mjs'

const legacyPatch = await readFile(new URL('../config/legacy-profile-patch-v0.6.yml', import.meta.url), 'utf8')

test('CLI 升级加入同一个酒馆启动器，重复安装不产生重复项', async t => {
  const dshHome = await mkdtemp(path.join(tmpdir(), 'tavern-cli-profile-'))
  t.after(() => rm(dshHome, { recursive: true, force: true }))
  const sourceRoot = fileURLToPath(new URL('../', import.meta.url))
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  const profileManifest = path.join(profileDir, 'package.json')
  const options = { sourceRoot, profileDir, dshHome }
  await mkdir(profileDir, { recursive: true })
  await writeFile(profileManifest, JSON.stringify({
    name: 'dsh-profile-tavern',
    dsh: { profile: { bundles: ['user-plugin'] } },
    dependencies: { 'user-plugin': '1.0.0' },
  }))
  const previousMobileLayout = process.env.DSH_TAVERN_MOBILE_LAYOUT
  t.after(() => {
    if (previousMobileLayout === undefined) delete process.env.DSH_TAVERN_MOBILE_LAYOUT
    else process.env.DSH_TAVERN_MOBILE_LAYOUT = previousMobileLayout
  })
  process.env.DSH_TAVERN_MOBILE_LAYOUT = '0'
  const { manifest } = prepareProfileConfiguration('cli', undefined, options)
  assert.equal(manifest.dependencies['dsh-tavern'], 'link:' + path.join(sourceRoot, 'tavern-plugin', 'packages', 'dsh-tavern').replaceAll(path.sep, '/'))
  assert.ok(manifest.dsh.profile.bundles.includes('dsh-tavern'))
  assert.ok(manifest.dshTavern.managedDependencies.includes('dsh-tavern'))
  assert.equal(manifest.dependencies['user-plugin'], '1.0.0')
  await writeFile(profileManifest, JSON.stringify(manifest))
  assert.deepEqual(prepareProfileConfiguration('cli', undefined, options).manifest, manifest)
  process.env.DSH_TAVERN_MOBILE_LAYOUT = '1'
  const mobile = prepareProfileConfiguration('cli', undefined, options).manifest
  assert.ok(!mobile.dsh.profile.bundles.includes('dsh-tavern'))
  assert.equal(mobile.dependencies['dsh-tavern'], undefined)
})

function sourceManifest() {
  return {
    dependencies: {
      'dsh-web-mobile': '2.4.1',
      'dsh-better-sidebar': '0.16.0',
      'dsh-tavern-plugin': 'link:./tavern-plugin',
      'dsh-tavern-remote': 'link:./tavern-plugin/packages/dsh-tavern-remote',
    },
    dsh: {
      profile: {
        bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', 'dsh-web-mobile', 'dsh-better-sidebar', 'dsh-tavern-plugin', 'dsh-tavern-remote'],
      },
    },
  }
}

for (const recorded of [false, true]) {
  test(`移动端插件改名迁移不重复加载，并保留用户插件（管理记录：${recorded}）`, () => {
    const oldName = '@dsh-external/dsh-mobile-nav'
    const current = {
      dependencies: { [oldName]: 'github:mexiaosqwq/dsh-web-mobile#old', 'user-plugin': 'link:/user/plugin' },
      dsh: { profile: { bundles: [oldName, 'user-plugin'] } },
      ...(recorded ? { dshTavern: { managedBundles: [oldName], managedDependencies: [oldName] } } : {}),
    }
    const options = { source: sourceManifest(), current, pluginPath: '/app/tavern-plugin', dataRoot: '/data', host: 'android' }
    const next = mergeProfileManifest(options)
    assert.equal(next.dependencies[oldName], undefined)
    assert.equal(next.dsh.profile.bundles.includes(oldName), false)
    assert.equal(next.dependencies['dsh-web-mobile'], '2.4.1')
    assert.equal(next.dsh.profile.bundles.filter(name => name === 'dsh-web-mobile').length, 1)
    assert.equal(next.dependencies['user-plugin'], 'link:/user/plugin')
    assert.ok(next.dsh.profile.bundles.includes('user-plugin'))
    assert.deepEqual(mergeProfileManifest({ ...options, current: next }), next)
  })
}

for (const host of ['desktop', 'next', 'android', 'cli']) {
  for (const recorded of [false, true]) {
    test(`平台移动插件选择与重复升级：${host}，管理记录：${recorded}`, async () => {
      const source = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
      const names = ['dsh-web-mobile', '@dsh-external/dsh-mobile-nav', 'dsh-pocket']
      const current = {
        dependencies: { ...Object.fromEntries(names.map(name => [name, '1.0.0'])), 'user-extra': '3.0.0' },
        dsh: { profile: { bundles: [...names, 'user-extra'] } },
        ...(recorded ? { dshTavern: { managedBundles: ['dsh-web-mobile'], managedDependencies: ['dsh-web-mobile'] } } : {}),
      }
      const options = { source, pluginPath: '/app/tavern-plugin', dataRoot: '/data', host }
      const next = mergeProfileManifest({ ...options, current })
      assert.equal(next.dsh.bundle, undefined)
      const selected = host === 'android' ? 'dsh-web-mobile' : ['desktop', 'next'].includes(host) ? 'dsh-pocket' : null
      // CLI ships no layout: only what Tavern managed before goes; user-installed layouts stay.
      const kept = selected ? [selected] : recorded ? ['@dsh-external/dsh-mobile-nav', 'dsh-pocket'] : ['dsh-pocket']
      if (selected) {
        const expectedSpec = source.dependencies[selected] ?? source.devDependencies[selected]
        const resolvedSpec = typeof expectedSpec === 'string' && expectedSpec.startsWith('link:./tavern-plugin')
          ? 'link:' + path.resolve('/app', expectedSpec.slice('link:'.length)).replaceAll(path.sep, '/')
          : expectedSpec
        assert.equal(next.dependencies[selected], resolvedSpec)
        assert.ok(next.dshTavern.managedBundles.includes(selected))
        assert.ok(next.dshTavern.managedDependencies.includes(selected))
      }
      assert.equal(next.dependencies['user-extra'], '3.0.0')
      assert.ok(next.dsh.profile.bundles.includes('user-extra'))
      for (const name of names) {
        assert.equal(next.dsh.profile.bundles.filter(value => value === name).length, kept.includes(name) ? 1 : 0)
        if (!kept.includes(name)) assert.equal(next.dependencies[name], undefined)
        else if (!selected) assert.equal(next.dependencies[name], '1.0.0')
      }
      assert.deepEqual(mergeProfileManifest({ ...options, current: next }), next)
      const fresh = mergeProfileManifest(options)
      assert.deepEqual(fresh.dsh.profile.bundles.filter(name => names.includes(name)), selected ? [selected] : [])
      // Every bundle the repository links from tavern-plugin is installed with it (a bundle without its
      // dependency is skipped at startup, e.g. the asset library).
      const linked = Object.entries(source.devDependencies).filter(([name, spec]) => spec.startsWith('link:./tavern-plugin') && fresh.dsh.profile.bundles.includes(name))
      assert.ok(linked.some(([name]) => name === 'dsh-asset-library'))
      for (const [name, spec] of linked) assert.equal(fresh.dependencies[name], 'link:' + path.resolve('/app', spec.slice('link:'.length)).replaceAll(path.sep, '/'), name)
      for (const manifest of [next, fresh]) {
        assert.equal(manifest.dependencies['dsh-dream-skin'], 'link:' + path.resolve('/app/tavern-plugin/packages/dsh-dream-skin').replaceAll(path.sep, '/'))
        assert.equal(manifest.dsh.profile.bundles.filter(name => name === 'dsh-dream-skin').length, 1)
        assert.ok(manifest.dshTavern.managedDependencies.includes('dsh-dream-skin'))
      }
      const manualSkin = mergeProfileManifest({ ...options, current: {
        ...current,
        dependencies: { ...current.dependencies, 'dsh-dream-skin': '^9.23.0' },
        dsh: { profile: { bundles: [...current.dsh.profile.bundles, 'dsh-dream-skin'] } },
      } })
      assert.equal(manualSkin.dependencies['dsh-dream-skin'], next.dependencies['dsh-dream-skin'])
      assert.equal(manualSkin.dsh.profile.bundles.filter(name => name === 'dsh-dream-skin').length, 1)
    })
  }
}

test('侧栏版本和补丁跟随宿主，较早的 0.2.2 预发布版沿用旧版', async () => {
  const source = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const workspace = await readFile(new URL('../pnpm-workspace.yaml', import.meta.url), 'utf8')
  const options = { source, pluginPath: '/app/tavern-plugin', dataRoot: '/data', host: 'desktop' }
  for (const [dshVersion, sidebar] of [
    ['0.2.0-rc.2', '0.26.0'],
    ['0.2.1-rc.2', '0.28.0'],
    ['0.2.2-rc.1', '0.28.0'],
    ['0.2.2-rc.2', '0.33.0'],
    ['0.2.2-rc.5', '0.33.0'],
    ['0.2.2', '0.33.0'],
    ['0.3.0-rc.1', '0.35.1'],
    ['0.3.0-rc.2', '0.35.1'],
  ]) {
    const manifest = mergeProfileManifest({ ...options, dshVersion })
    assert.equal(manifest.dependencies['dsh-better-sidebar'], sidebar, dshVersion)
    const { patchedDependencies } = parseDocument(prepareProfileWorkspace(workspace, manifest)).toJS()
    const key = 'dsh-better-sidebar@' + sidebar
    assert.deepEqual(Object.keys(patchedDependencies).filter(name => name.startsWith('dsh-better-sidebar@')), [key])
    assert.equal(patchedDependencies[key], 'patches/' + key + '.patch')
  }
})

test('首次迁移按 YAML 结构移除旧项目配置并保留用户覆盖', () => {
  const current = `# 用户排版可以不同
- config:
    root: !!js dshHomePath('profile-data', 'tavern', 'sessions')
  id: session-persistence-jsonl
- id: bash-sandbox
  config:
    timeoutMs: 1234
    maxTimeoutMs: 5678
- id: user-extra
  config:
    enabled: true
- insert:
    - name: dsh-tavern-plugin
      inject: [fs, llm, webServer, tools, agentDefaultModel, sandboxPolicy, shell, agentPresets]
      id: dsh-tavern
    - id: user-insert
      name: user-extra-plugin
`

  const migrated = migrateLegacyProfilePatch(current, legacyPatch)
  const parsed = parseDocument(migrated)
  assert.equal(parsed.errors.length, 0)
  assert.deepEqual(parsed.toJS(), [
    { id: 'bash-sandbox', config: { timeoutMs: 1234, maxTimeoutMs: 5678 } },
    { id: 'user-extra', config: { enabled: true } },
    { insert: [{ id: 'user-insert', name: 'user-extra-plugin' }] },
  ])
})

test('酒馆 profile 升级时保留 dsh-agy-link（即使旧版 APK 曾误写入 managedBundles）', () => {
  const sourceManifest = {
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-web-app', 'dsh-web-mobile', 'dsh-tavern-plugin'] } },
    dependencies: { '@deepseek-ai/dsh-web-app': '0.2.1' },
    devDependencies: { 'dsh-tavern-plugin': 'link:./tavern-plugin', 'dsh-web-mobile': 'link:./tavern-plugin/packages/dsh-web-mobile' },
  }
  const currentManifest = {
    name: 'dsh-profile-tavern',
    dependencies: {
      'dsh-tavern-plugin': 'link:/old/tavern-plugin',
      'dsh-agy-link': 'link:../../../../agy-link',
    },
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-web-app', 'dsh-web-mobile', 'dsh-tavern-plugin', 'dsh-agy-link'] } },
    dshTavern: { managedBundles: ['@deepseek-ai/dsh-web-app', 'dsh-web-mobile', 'dsh-tavern-plugin', 'dsh-agy-link'] },
  }
  const merged = mergeProfileManifest({
    source: sourceManifest,
    current: currentManifest,
    pluginPath: '/tmp/src/tavern-plugin',
    dataRoot: '/tmp/data',
    host: 'cli',
    mobileLayout: true,
  })
  assert.ok(merged.dsh.profile.bundles.includes('dsh-agy-link'), 'dsh.profile.bundles 保留 dsh-agy-link')
  assert.equal(merged.dependencies['dsh-agy-link'], 'link:../../../../agy-link', 'dependencies 保留相对 link')
  assert.ok(!merged.dshTavern.managedBundles.includes('dsh-agy-link'), 'managedBundles 不再包含 dsh-agy-link')
})
