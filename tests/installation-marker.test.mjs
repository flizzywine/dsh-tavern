import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { persistInstallationFile } from '../bin/launcher-environment.mjs'

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'tavern-install-marker-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const userHome = path.join(root, 'home'), defaultHome = path.join(userHome, '.dsh-tavern')
  const source = path.join(root, 'repo'), benchHome = path.join(root, 'bench-home')
  for (const directory of [userHome, source, benchHome]) mkdirSync(directory, { recursive: true })
  return { userHome, defaultHome, source, benchHome, file: path.join(source, '.dsh-tavern-local.json') }
}

test('临时 CLI 数据目录不改写源码目录已有安装标记', t => {
  const f = fixture(t)
  const original = JSON.stringify({ host: 'cli', dshHome: f.defaultHome, backupRoot: '/machine/backups' }) + '\n'
  writeFileSync(f.file, original)
  assert.equal(persistInstallationFile({
    host: 'cli', dshHome: f.benchHome, sourceRoot: f.source,
    env: { DSH_TAVERN_CLI_HOME: f.benchHome }, homeDirectory: f.userHome,
  }, f.file), false)
  assert.equal(readFileSync(f.file, 'utf8'), original)
})

test('没有显式覆盖时照常写入默认位置并保留机器字段', t => {
  const f = fixture(t)
  writeFileSync(f.file, JSON.stringify({ backupRoot: '/machine/backups' }))
  assert.equal(persistInstallationFile({
    host: 'cli', dshHome: f.benchHome, sourceRoot: f.source,
    env: {}, homeDirectory: f.userHome,
  }, f.file), true)
  const marker = JSON.parse(readFileSync(f.file, 'utf8'))
  assert.equal(marker.host, 'cli')
  assert.equal(marker.dshHome, f.benchHome)
  assert.equal(marker.backupRoot, '/machine/backups')
})

test('安装到 CLI 数据目录内的程序仍会记录自己的目录', t => {
  const f = fixture(t)
  const app = path.join(f.benchHome, 'apps', 'dsh-tavern'), file = path.join(app, '.dsh-tavern-local.json')
  mkdirSync(app, { recursive: true })
  assert.equal(persistInstallationFile({
    host: 'cli', dshHome: f.benchHome, sourceRoot: app,
    env: { DSH_TAVERN_CLI_HOME: f.benchHome }, homeDirectory: f.userHome,
  }, file), true)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).dshHome, f.benchHome)
})

test('显式回到默认 CLI 目录会写入标记', t => {
  const f = fixture(t)
  assert.equal(persistInstallationFile({
    host: 'cli', dshHome: f.defaultHome, sourceRoot: f.source,
    env: { DSH_TAVERN_CLI_HOME: f.defaultHome }, homeDirectory: f.userHome,
  }, f.file), true)
  assert.equal(JSON.parse(readFileSync(f.file, 'utf8')).dshHome, f.defaultHome)
})

test('标记已经指向同一个自定义目录时允许重新写入', t => {
  const f = fixture(t)
  writeFileSync(f.file, JSON.stringify({ host: 'cli', dshHome: f.benchHome }))
  assert.equal(persistInstallationFile({
    host: 'cli', dshHome: f.benchHome, sourceRoot: f.source,
    env: { DSH_TAVERN_CLI_HOME: f.benchHome }, homeDirectory: f.userHome,
  }, f.file), true)
})

test('新源码目录首次使用临时目录安装时不会留下临时标记', t => {
  const f = fixture(t)
  assert.equal(persistInstallationFile({
    host: 'cli', dshHome: f.benchHome, sourceRoot: f.source,
    env: { DSH_TAVERN_CLI_HOME: f.benchHome }, homeDirectory: f.userHome,
  }, f.file), false)
  assert.equal(existsSync(f.file), false)
})

test('非 CLI 宿主不受 CLI 目录覆盖规则影响', t => {
  const f = fixture(t)
  assert.equal(persistInstallationFile({
    host: 'desktop', dshHome: f.benchHome, sourceRoot: f.source,
    env: { DSH_TAVERN_CLI_HOME: f.benchHome }, homeDirectory: f.userHome,
  }, f.file), true)
})
