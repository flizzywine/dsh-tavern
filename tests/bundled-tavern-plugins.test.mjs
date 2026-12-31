// 随酒馆发行、但身份是「酒馆插件」的内置插件：装进 <data>/plugins，插件页才列得出来。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { installBundledTavernPlugins, SOURCE_FILE } from '../bin/bundled-tavern-plugins.mjs'
import { syncBundledTavernPlugins } from '../bin/service-lifecycle.mjs'
import { createUserPluginInstaller } from '../tavern-plugin/lib/domain/user-plugin-install.js'
import { DISABLED_FILE, RESTART_FILE, syncUserPlugins } from '../tavern-plugin/lib/domain/user-plugins.js'
import { TAVERN_PLUGIN_API_VERSION } from '../tavern-plugin/lib/domain/plugin-manifest.js'
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { readAchievementLibrary } from '../tavern-plugin/packages/dsh-tavern/lib/achievements.mjs'
import { name as achievementPluginName } from '../tavern-plugin/packages/dsh-tavern-achievements/lib/index.js'

const FOLDER = 'dsh-tavern-plot-compass'
const quiet = { warn() {}, log() {} }

function makeSource(t, { version = '1.0.0', folder = FOLDER, name = folder } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'tavern-plugin-src-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = path.join(root, 'tavern-plugin', 'packages', folder)
  mkdirSync(path.join(dir, 'lib'), { recursive: true })
  mkdirSync(path.join(dir, 'src', 'client'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name, version, type: 'module', main: 'lib/index.js',
    exports: { '.': './lib/index.js', './client': './client.js' },
    dsh: { compatibility: { tavernApiVersion: 8 } },
  }))
  writeFileSync(path.join(dir, 'cordis.patch.yml'), '- insert: []\n')
  writeFileSync(path.join(dir, 'lib', 'index.js'), 'export const bundled = ' + JSON.stringify(version) + '\n')
  writeFileSync(path.join(dir, 'client.js'), '// client ' + version + '\n')
  writeFileSync(path.join(dir, 'build.mjs'), '// build input\n')
  writeFileSync(path.join(dir, 'src', 'client', 'main.js'), '// source\n')
  return { root, dir }
}

test('已整合进侧边导演的旧人物设计内置副本在同步时自动清理，保留非内置目录', t => {
  const name = 'dsh-tavern-character-design'
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-character-design-retired-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  const legacyDir = path.join(dataRoot, 'plugins', name)
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')
  mkdirSync(legacyDir, { recursive: true })
  writeFileSync(path.join(legacyDir, 'package.json'), JSON.stringify({ name, version: '1.0.0' }))
  writeFileSync(path.join(legacyDir, SOURCE_FILE), JSON.stringify({ kind: 'builtin', bundled: true, version: '1.0.0' }))

  const retired = installBundledTavernPlugins({
    sourceRoot: fileURLToPath(new URL('../', import.meta.url)),
    dataRoot, profileDir, packageName: name, logger: quiet
  })
  assert.equal(retired.length, 1)
  assert.equal(retired[0].action, 'retired')
  assert.equal(existsSync(legacyDir), false)

  // 非内置来源（如用户自定义插件）不被自动删除
  mkdirSync(legacyDir, { recursive: true })
  writeFileSync(path.join(legacyDir, 'package.json'), JSON.stringify({ name, version: '2.0.0' }))
  const kept = installBundledTavernPlugins({
    sourceRoot: fileURLToPath(new URL('../', import.meta.url)),
    dataRoot, profileDir, packageName: name, logger: quiet
  })
  assert.equal(kept.length, 0)
  assert.equal(existsSync(legacyDir), true)
})

test('已整合进剧本库的旧文风参考内置副本在同步时自动清理，保留非内置目录', t => {
  const name = 'dsh-tavern-style-recall'
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-style-recall-retired-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  const legacyDir = path.join(dataRoot, 'plugins', name)
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')
  mkdirSync(legacyDir, { recursive: true })
  writeFileSync(path.join(legacyDir, 'package.json'), JSON.stringify({ name, version: '1.7.0' }))
  writeFileSync(path.join(legacyDir, SOURCE_FILE), JSON.stringify({ kind: 'builtin', bundled: true, version: '1.7.0' }))

  const retired = installBundledTavernPlugins({
    sourceRoot: fileURLToPath(new URL('../', import.meta.url)),
    dataRoot, profileDir, packageName: name, logger: quiet
  })
  assert.equal(retired.length, 1)
  assert.equal(retired[0].action, 'retired')
  assert.match(retired[0].reason, /剧本库/)
  assert.equal(existsSync(legacyDir), false)

  mkdirSync(legacyDir, { recursive: true })
  writeFileSync(path.join(legacyDir, 'package.json'), JSON.stringify({ name, version: '2.0.0' }))
  const kept = installBundledTavernPlugins({
    sourceRoot: fileURLToPath(new URL('../', import.meta.url)),
    dataRoot, profileDir, packageName: name, logger: quiet
  })
  assert.equal(kept.length, 0)
  assert.equal(existsSync(legacyDir), true)
})

test('服务启动同步函数会更新数据目录下的内置插件并在无改动时安静跳过', t => {
  const source = makeSource(t, { version: '1.0.0' })
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-service-home-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })

  const logs = []
  const logger = { log: message => logs.push(message), warn: message => logs.push(message) }
  const first = syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, profileDir, logger })
  assert.equal(first[0].action, 'installed')
  assert.ok(logs.some(line => line.includes(`已内置插件 ${FOLDER} 1.0.0`)))

  logs.length = 0
  const second = syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, profileDir, logger })
  assert.equal(second[0].action, 'skipped')
  assert.equal(logs.length, 0)

  writeFileSync(path.join(source.dir, 'client.js'), '// rebuilt client\n')
  const guardPath = path.join(dshHome, 'profile-data', 'tavern', 'data', 'plugins', FOLDER, '.tavern-entry.mjs')
  writeFileSync(guardPath, '// existing guard\n')
  const third = syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, profileDir, logger })
  assert.equal(third[0].action, 'upgraded')
  assert.ok(logs.some(line => line.includes(`已同步内置插件 ${FOLDER}：已同步最新副本（1.0.0）`)))
  assert.equal(
    readFileSync(path.join(dshHome, 'profile-data', 'tavern', 'data', 'plugins', FOLDER, 'client.js'), 'utf8'),
    '// rebuilt client\n',
  )
  assert.equal(readFileSync(guardPath, 'utf8'), '// existing guard\n', '就地升级内置插件时应保留 .tavern-entry.mjs')
  const fourth = syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, profileDir, logger })
  assert.equal(fourth[0].action, 'skipped', '存在 .tavern-entry.mjs 时热启动应命中 stat 指纹快速跳过')
})

test('startService 在拉起 DSH 进程前调用 syncBundledTavernPlugins', () => {
  const lifecycle = readFileSync(new URL('../bin/service-lifecycle.mjs', import.meta.url), 'utf8')
  const start = lifecycle.slice(lifecycle.indexOf('export async function startService('))
  const syncIndex = start.indexOf('syncBundledTavernPlugins()')
  const spawnIndex = start.indexOf('child = spawn(')
  assert.ok(syncIndex > 0, 'startService 应调用 syncBundledTavernPlugins()')
  assert.ok(spawnIndex > syncIndex, 'syncBundledTavernPlugins() 应在拉起进程前执行')
})

test('服务启动同步函数同时同步内置剧情生图插件，同版本改代码也会更新并保留用户数据', t => {
  const source = makeSource(t, { version: '1.0.0' })
  const imageDir = path.join(source.root, 'tavern-plugin', 'packages', 'dsh-tavern-image-bundled')
  mkdirSync(path.join(imageDir, 'lib'), { recursive: true })
  writeFileSync(path.join(imageDir, 'package.json'), JSON.stringify({
    name: 'dsh-tavern-image',
    version: '3.17.44',
    main: './lib/index.js',
    dsh: { tavern: { sceneImages: 'delegate' } },
  }))
  writeFileSync(path.join(imageDir, 'BUNDLED-VERSION.json'), JSON.stringify({ name: 'dsh-tavern-image', version: '3.17.44' }))
  writeFileSync(path.join(imageDir, 'cordis.patch.yml'), '[]\n')
  writeFileSync(path.join(imageDir, 'lib', 'index.js'), 'export const imageV = 1\n')
  writeFileSync(path.join(imageDir, 'client.js'), '// image client v1\n')

  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-service-image-home-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })

  const logs = []
  const logger = { log: message => logs.push(message), warn: message => logs.push(message) }
  const first = syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, profileDir, logger })
  assert.equal(first.find(item => item.packageName === 'dsh-tavern-image')?.action, 'installed')

  const installedDir = path.join(dshHome, 'profile-data', 'tavern', 'data', 'plugins', 'dsh-tavern-image')
  writeFileSync(path.join(installedDir, 'config.json'), '{"apiKey":"keep-user-key"}')

  logs.length = 0
  const second = syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, profileDir, logger })
  assert.equal(second.find(item => item.packageName === 'dsh-tavern-image')?.action, 'skipped')
  assert.equal(logs.length, 0)

  writeFileSync(path.join(imageDir, 'client.js'), '// image client v2 same version\n')
  const third = syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, profileDir, logger })
  assert.equal(third.find(item => item.packageName === 'dsh-tavern-image')?.action, 'upgraded')
  assert.equal(readFileSync(path.join(installedDir, 'client.js'), 'utf8'), '// image client v2 same version\n')
  assert.equal(readFileSync(path.join(installedDir, 'config.json'), 'utf8'), '{"apiKey":"keep-user-key"}')
})

async function checkBundledLoadDefault(t, folder) {
  const source = makeSource(t, { folder })
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-service-home-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')

  const syncBundled = () => syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, dataRoot, profileDir, logger: quiet })
    .find(item => item.packageName === folder)
  const sync = () => syncUserPlugins({ dataRoot, dshHome, logger: quiet })
  const installer = createUserPluginInstaller({ dataRoot, sync })
  const patch = path.join(profileDir, 'cordis.patch.yml')
  const patchHasPlugin = () => readFileSync(patch, 'utf8').includes(`tavern-user-plugin-${folder}`)
  const installed = syncBundled()
  assert.equal(installed.action, 'installed')
  assert.equal((await installer.list())[0].enabled, true)
  await sync()
  assert.equal(patchHasPlugin(), true)

  // Simulate the old installer's automatic marker without a change to the package digest.
  const sourceFile = path.join(installed.target, SOURCE_FILE)
  const recorded = JSON.parse(readFileSync(sourceFile, 'utf8'))
  const legacySource = JSON.stringify({ ...recorded, defaultDisabled: true })
  writeFileSync(sourceFile, legacySource)
  writeFileSync(path.join(installed.target, DISABLED_FILE), '')
  assert.equal((await installer.list())[0].state, 'disabled')
  assert.equal(syncBundled().action, 'upgraded')
  assert.equal((await installer.list())[0].enabled, true)
  assert.equal(syncBundled().action, 'skipped')

  // A manual disable must survive migration and later updates.
  await installer.disable(folder)
  writeFileSync(sourceFile, legacySource)
  assert.equal(syncBundled().action, 'upgraded')
  assert.equal((await installer.list())[0].state, 'disabled')
  assert.deepEqual((await sync()).plugins, [])
  assert.equal(patchHasPlugin(), false)

  writeFileSync(path.join(source.dir, 'client.js'), '// updated client\n')
  assert.equal(syncBundled().action, 'upgraded')
  assert.equal((await installer.list())[0].state, 'disabled')
}

for (const folder of ['dsh-tavern-fate-dice', 'dsh-tavern-plot-compass', 'dsh-tavern-story-director']) {
  test(`${folder} 默认加载，迁移旧版自动停用标记并保留手动停用`, t => checkBundledLoadDefault(t, folder))
}

test('记忆簿内置副本默认关闭，手动开启后持续生效，且可干净替换旧版手动 ZIP 安装并保留用户数据', async t => {
  const sourceRoot = fileURLToPath(new URL('..', import.meta.url))
  const folder = 'dsh-tavern-memory-book'
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-memory-book-bundle-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')

  const sync = () => syncUserPlugins({ dataRoot, dshHome, logger: quiet })
  const installer = createUserPluginInstaller({ dataRoot, sync })
  const syncBundled = () => syncBundledTavernPlugins({ sourceRoot, dshHome, dataRoot, profileDir, logger: quiet })
    .find(item => item.packageName === folder)
  const listed = async () => (await installer.list()).find(item => item.folder === folder)

  // 1. 全新安装默认关闭
  const fresh = syncBundled()
  assert.equal(fresh.action, 'installed')
  assert.equal((await listed()).source.kind, 'builtin')
  assert.equal((await listed()).enabled, false)
  assert.equal((await listed()).state, 'disabled')
  assert.equal((await sync()).plugins.some(p => p.name === folder), false)

  // 手动开启后注册进运行清单，且后续同步保持开启
  await installer.enable(folder)
  assert.equal((await listed()).enabled, true)
  assert.ok((await sync()).plugins.some(p => p.name === folder && p.main === './index.mjs'))
  assert.equal(syncBundled().action, 'skipped')
  assert.equal((await listed()).enabled, true)

  // 2. 模拟用户之前手动通过 ZIP 安装了 0.1.0 旧版（处于启用状态），并留有 plugin-data 记忆数据
  rmSync(fresh.target, { recursive: true, force: true })
  const oldZip = writeZipEntries([
    { path: 'package.json', content: JSON.stringify({ name: folder, version: '0.1.0', type: 'module', exports: { '.': './index.mjs', './client': './client.js' } }) },
    { path: 'index.mjs', content: 'export const name = "dsh-tavern-memory-book"; export function apply() {}' },
    { path: 'client.js', content: '// old zip client' },
  ])
  assert.equal((await installer.installFromZip(oldZip, 'dsh-tavern-memory-book.zip')).folder, folder)
  assert.equal((await listed()).source.kind, 'zip')
  const pluginDataDir = path.join(dataRoot, 'plugin-data')
  mkdirSync(pluginDataDir, { recursive: true })
  const userDataFile = path.join(pluginDataDir, `${folder}.json`)
  const userData = JSON.stringify({ every: 10, budget: 1500 })
  writeFileSync(userDataFile, userData)

  // 同步内置版：应干净升级为 builtin、保留既有启用状态、不碰 plugin-data
  const upgraded = syncBundled()
  assert.equal(upgraded.action, 'upgraded')
  assert.equal((await listed()).source.kind, 'builtin')
  assert.equal((await listed()).enabled, true)
  assert.equal(readFileSync(userDataFile, 'utf8'), userData)
  assert.equal(syncBundled().action, 'skipped')
  await assert.rejects(installer.remove(folder), /内置插件/)
  const synced = await sync()
  assert.ok(synced.plugins.some(p => p.name === folder && p.main === './index.mjs'))

  // 旧版面板中的全局暂停只迁移一次，手动启用后不会再读取旧开关。
  rmSync(fresh.target, { recursive: true, force: true })
  await installer.installFromZip(oldZip, 'dsh-tavern-memory-book.zip')
  const pausedData = JSON.stringify({ on: false, every: 10, budget: 1500 })
  writeFileSync(userDataFile, pausedData)
  assert.equal(syncBundled().action, 'upgraded')
  assert.equal((await listed()).enabled, false)
  assert.equal(readFileSync(userDataFile, 'utf8'), pausedData)
  await installer.enable(folder)
  assert.equal(syncBundled().action, 'skipped')
  assert.equal((await listed()).enabled, true)
  await installer.disable(folder)
  assert.equal(syncBundled().action, 'skipped')
  assert.equal((await listed()).enabled, false)
})

test('发行副本默认启用，旧名成就 ZIP 迁移到新名并保留记录和停用状态', async t => {
  const sourceRoot = new URL('..', import.meta.url)
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-achievement-bundle-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')
  const sync = () => syncUserPlugins({ dataRoot, dshHome, logger: quiet })
  const installer = createUserPluginInstaller({ dataRoot, sync })
  const bundled = () => syncBundledTavernPlugins({ sourceRoot: fileURLToPath(sourceRoot), dshHome, dataRoot, profileDir, logger: quiet })
    .find(item => item.packageName === achievementPluginName)
  const listed = async () => (await installer.list()).find(item => item.name === achievementPluginName)
  const registered = async () => (await sync()).plugins.filter(plugin => [achievementPluginName, previousName].includes(plugin.name))
  const previousName = 'dsh-tavern-adventure-medal'
  const fresh = bundled()
  assert.equal(fresh.action, 'installed')
  assert.equal((await listed()).source.kind, 'builtin')
  assert.equal((await listed()).enabled, true)
  assert.deepEqual((await registered()).map(plugin => plugin.main), ['./lib/index.js'])

  // Replace the fixture with a ZIP using the previous package identity.
  rmSync(fresh.target, { recursive: true })
  const manifest = JSON.parse(readFileSync(new URL('tavern-plugin/packages/dsh-tavern-achievements/package.json', sourceRoot), 'utf8'))
  const archive = writeZipEntries([
    { path: 'package.json', content: JSON.stringify({ ...manifest, name: previousName, version: '2.8.4', exports: { ...manifest.exports, '.': './index.mjs' } }) },
    { path: 'index.mjs', content: 'export function apply() {}' },
    { path: 'client.js', content: '// old client' },
  ])
  assert.equal((await installer.installFromZip(archive, 'older-achievements.zip')).folder, previousName)
  const legacyTarget = path.join(dataRoot, 'plugins', previousName)
  assert.equal((await installer.list()).find(item => item.name === previousName).source.kind, 'zip')
  await installer.disable(previousName)
  const recordDir = path.join(dataRoot, 'plugin-data')
  const recordFile = path.join(recordDir, previousName + '.json')
  const record = JSON.stringify({ version: 1, achievements: [
    { id: 'gold', rounds: 500, title: '史诗', earned: true, unlockedAt: 1000, contextChars: 1263067 },
  ] })
  mkdirSync(recordDir, { recursive: true })
  writeFileSync(recordFile, record)

  const migrated = bundled()
  assert.equal(migrated.action, 'upgraded')
  assert.equal(migrated.target, fresh.target)
  assert.equal(migrated.installedVersion, '2.8.4')
  assert.equal(existsSync(legacyTarget), false)
  assert.equal(existsSync(path.join(dataRoot, 'plugin-backups', previousName + '-renamed', 'index.mjs')), true)
  assert.equal((await listed()).source.kind, 'builtin')
  assert.equal((await listed()).enabled, false)
  assert.deepEqual(await registered(), [])
  assert.equal(readFileSync(recordFile, 'utf8'), record)
  assert.equal((await readAchievementLibrary(dshHome))[0].contextChars, 1263067)
  await assert.rejects(installer.remove(achievementPluginName), /内置插件/)
  await installer.enable(achievementPluginName)
  assert.deepEqual((await registered()).map(plugin => [plugin.name, plugin.main]), [[achievementPluginName, './lib/index.js']])
  assert.equal((await installer.installFromZip(archive, 'older-achievements.zip')).folder, previousName)
  assert.equal(bundled().action, 'skipped')
  assert.equal(existsSync(legacyTarget), false)
  assert.equal((await listed()).enabled, true)
})

test('命运之骰只安装校验通过的 Release，酒馆同步保留较新的兼容版本', async t => {
  const folder = 'dsh-tavern-fate-dice'
  const repo = 'bigmalove/' + folder
  const dataRoot = mkdtempSync(path.join(tmpdir(), 'tavern-release-data-'))
  t.after(() => rmSync(dataRoot, { recursive: true, force: true }))
  const sync = source => syncBundledTavernPlugins({ sourceRoot: source.root, dataRoot, profileDir: path.join(dataRoot, 'profile'), logger: quiet })
    .find(item => item.packageName === folder)
  const oldSource = makeSource(t, { version: '1.4.2', folder })
  const { target: installed } = sync(oldSource)
  const manifest = () => JSON.parse(readFileSync(path.join(installed, 'package.json'), 'utf8'))
  const record = () => JSON.parse(readFileSync(path.join(installed, SOURCE_FILE), 'utf8'))
  const zipFor = (version, minimumApi) => writeZipEntries([
    { path: 'package.json', content: JSON.stringify({ ...manifest(), version, dsh: { compatibility: { tavernApiVersion: minimumApi } } }) },
    { path: 'lib/index.js', content: 'export const independent = true' },
    { path: 'client.js', content: '// independent release' },
  ])
  const api = 'https://api.github.com/repos/' + repo + '/releases/latest'
  const releaseZip = 'https://github.com/' + repo + '/releases/download/v1.5.0/fate-dice-1.5.0.zip'
  const sha256 = zip => 'sha256:' + createHash('sha256').update(zip).digest('hex')
  let archive = zipFor('1.5.0', TAVERN_PLUGIN_API_VERSION + 1)
  let digest = sha256(archive)
  let downloaded = archive
  const calls = []
  const installer = createUserPluginInstaller({ dataRoot, fetchImpl: async url => {
    calls.push(url)
    if (url === api) return Response.json({ tag_name: 'v1.5.0', assets: [{ name: 'fate-dice-1.5.0.zip', size: archive.length, digest }] })
    assert.equal(url, releaseZip)
    return new Response(downloaded)
  } })
  assert.equal((await installer.list())[0].source.releaseRepo, repo)

  const [blocked] = await installer.checkUpdates()
  assert.equal(blocked.status, 'blocked')
  assert.match(blocked.reason, /请先更新酒馆/)
  assert.equal(manifest().version, '1.4.2')
  await assert.rejects(installer.update(folder, 'v1.5.0:' + digest), /请先更新酒馆/)

  archive = zipFor('1.5.0', TAVERN_PLUGIN_API_VERSION)
  digest = sha256(archive)
  downloaded = archive
  const [available] = await installer.checkUpdates({ fresh: true })
  assert.equal(available.status, 'available')
  assert.equal(available.latest, 'v1.5.0')
  assert.deepEqual(await installer.checkUpdates(), [available])
  assert.deepEqual(calls, [api, releaseZip, api, releaseZip], '重复检查复用同一发布包的校验结果')
  await assert.rejects(installer.update(folder, 'stale-target'), /重新检查更新/)
  const corrupted = Buffer.from(archive)
  corrupted[0] ^= 1
  downloaded = corrupted
  await assert.rejects(installer.update(folder, available.target), /SHA-256 校验失败/)
  assert.equal(manifest().version, '1.4.2')

  downloaded = archive
  await installer.disable(folder)
  const updated = await installer.update(folder, available.target)
  assert.equal(updated.replaced, true)
  assert.equal(manifest().version, '1.5.0')
  assert.equal(record().kind, 'builtin')
  assert.equal(record().releaseRepo, repo)
  assert.equal(JSON.parse(readFileSync(path.join(installed, RESTART_FILE), 'utf8')).previousVersion, '1.4.2')
  assert.equal((await installer.list())[0].state, 'disabled')
  await assert.rejects(installer.remove(folder), /内置插件/)
  assert.equal(sync(oldSource).action, 'skipped')
  assert.equal(manifest().version, '1.5.0')
  assert.equal(sync(makeSource(t, { version: '1.5.1', folder })).action, 'upgraded')
  assert.equal(manifest().version, '1.5.1')
  assert.equal((await installer.list())[0].state, 'disabled')
})

test('内置插件同步按相对根目录路径计算内容摘要，子目录文件移动会触发同步升级', t => {
  const folder = 'dsh-tavern-fate-dice'
  const source = makeSource(t, { folder, version: '1.0.0' })
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-bundled-digest-path-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')

  mkdirSync(path.join(source.dir, 'lib', 'a'), { recursive: true })
  writeFileSync(path.join(source.dir, 'lib', 'a', 'helper.js'), 'export const x = 1\n')
  const syncBundled = () => syncBundledTavernPlugins({ sourceRoot: source.root, dshHome, dataRoot, profileDir, logger: quiet })
    .find(item => item.packageName === folder)

  const first = syncBundled()
  assert.equal(first.action, 'installed')
  assert.equal(syncBundled().action, 'skipped')

  // Move helper.js from lib/a/helper.js to lib/b/helper.js with identical content and version.
  rmSync(path.join(source.dir, 'lib', 'a'), { recursive: true, force: true })
  mkdirSync(path.join(source.dir, 'lib', 'b'), { recursive: true })
  writeFileSync(path.join(source.dir, 'lib', 'b', 'helper.js'), 'export const x = 1\n')
  const moved = syncBundled()
  assert.equal(moved.action, 'upgraded')
})

test('白手套随酒馆加载，升级保留单独停用标记与插件数据，已有其他目录时不重复安装', async t => {
  const packageName = 'dsh-tavern-pure-writer'
  const sourceRoot = fileURLToPath(new URL('..', import.meta.url))
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-white-glove-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')
  const install = () => installBundledTavernPlugins({ sourceRoot, dataRoot, profileDir, packageName, logger: quiet })[0]
  const sync = () => syncUserPlugins({ dataRoot, dshHome, logger: quiet })
  const fresh = install()
  assert.equal(fresh.action, 'installed')
  assert.equal(JSON.parse(readFileSync(path.join(fresh.target, SOURCE_FILE))).kind, 'builtin')
  assert.equal((await sync()).plugins.filter(p => p.name === packageName).length, 1)

  const data = path.join(dataRoot, 'plugin-data', packageName + '.json')
  mkdirSync(path.dirname(data), { recursive: true })
  const saved = JSON.stringify({ defaultSelection: { provider: 'test', model: 'test' } })
  writeFileSync(data, saved)
  rmSync(path.join(fresh.target, SOURCE_FILE))
  writeFileSync(path.join(fresh.target, 'package.json'), JSON.stringify({ name: packageName, version: '0.2.24' }))
  writeFileSync(path.join(fresh.target, DISABLED_FILE), '{}')
  assert.equal(install().action, 'upgraded')
  assert.equal((await sync()).plugins.some(p => p.name === packageName), false)
  assert.equal(readFileSync(data, 'utf8'), saved)

  rmSync(fresh.target, { recursive: true })
  const custom = path.join(dataRoot, 'plugins', 'custom-writer')
  mkdirSync(custom)
  writeFileSync(path.join(custom, 'package.json'), JSON.stringify({ name: packageName, version: '0.2.27' }))
  assert.equal(install().action, 'skipped')
  assert.equal(existsSync(fresh.target), false)
})

test('已拆出为独立插件的旧纸上剧场内置副本在同步时自动清理，保留用户独立安装目录', t => {
  const sourceRoot = fileURLToPath(new URL('..', import.meta.url))
  const dshHome = mkdtempSync(path.join(tmpdir(), 'tavern-paper-retired-'))
  t.after(() => rmSync(dshHome, { recursive: true, force: true }))
  const dataRoot = path.join(dshHome, 'profile-data', 'tavern', 'data')
  const profileDir = path.join(dshHome, 'profiles', 'tavern')
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(path.join(profileDir, 'package.json'), '{}')

  const target = path.join(dataRoot, 'plugins', 'dsh-tavern-paper-theater')
  mkdirSync(target, { recursive: true })
  writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name: 'dsh-tavern-paper-theater', version: '0.2.0' }))
  writeFileSync(path.join(target, SOURCE_FILE), JSON.stringify({ kind: 'builtin', bundled: true }))

  const retired = installBundledTavernPlugins({ sourceRoot, dataRoot, profileDir, packageName: 'dsh-tavern-paper-theater', logger: quiet })
  assert.equal(retired.length, 1)
  assert.equal(retired[0].action, 'retired')
  assert.equal(existsSync(target), false)

  // 用户通过 ZIP 独立安装（不含 builtin 标记）时必须原样保留。
  mkdirSync(target, { recursive: true })
  writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name: 'dsh-tavern-paper-theater', version: '0.2.0' }))
  const kept = installBundledTavernPlugins({ sourceRoot, dataRoot, profileDir, packageName: 'dsh-tavern-paper-theater', logger: quiet })
  assert.equal(kept.length, 0)
  assert.equal(existsSync(target), true)
})
