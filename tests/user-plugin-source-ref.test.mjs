import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { createUserPluginInstaller, SOURCE_FILE } from '../tavern-plugin/lib/domain/user-plugin-install.js'

const name = 'dsh-tavern-example'
const repo = 'example/' + name
const api = 'https://api.github.com/repos/' + repo
const stableCommit = 'ab12'.repeat(10)
const versions = { main: '1.0.0', stable: '2.0.0', [stableCommit]: '2.0.0', head: '3.0.0', Head: '4.0.0' }

// The default branch moved to stable. The old main is still a complete, installable package.
async function fixture(t, { apiOffline = false, missingCommit = false } = {}) {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'plugin-source-ref-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const requests = []
  const fetchImpl = async url => {
    requests.push(url)
    const { hostname, pathname } = new URL(url)
    if (hostname === 'codeload.github.com' || (apiOffline && hostname === 'api.github.com')) {
      throw new TypeError('offline')
    }
    if (url === api) return Response.json({ default_branch: 'stable' })
    if (url === api + '/commits?per_page=1') return Response.json([{ sha: stableCommit }])
    const [, ref, file] = pathname.match(/@([^/]+)(\/.*)?$/) || []
    if (Object.hasOwn(versions, ref) && !(missingCommit && ref === stableCommit)) {
      const files = {
        '/package.json': JSON.stringify({ name, version: versions[ref], type: 'module', exports: { '.': './index.mjs' } }),
        '/index.mjs': 'export function apply() {}',
      }
      if (hostname === 'data.jsdelivr.com' && !file) {
        return Response.json({ files: Object.entries(files).map(([name, body]) => ({ name, size: Buffer.byteLength(body) })) })
      }
      if (hostname === 'cdn.jsdelivr.net' && Object.hasOwn(files, file)) return new Response(files[file])
    }
    return new Response(null, { status: 404 })
  }
  const installer = createUserPluginInstaller({ dataRoot, fetchImpl })
  return async ref => {
    const result = await installer.installFromGithub(ref ? `https://github.com/${repo}/tree/${ref}` : repo)
    const source = JSON.parse(await readFile(path.join(dataRoot, 'plugins', name, SOURCE_FILE), 'utf8'))
    return { version: result.version, repo: source.repo, ref: source.ref, resolved: source.resolved, requests }
  }
}

test('默认分支 stable 的提交可取时，使用该提交并记录来源', async t => {
  const install = await fixture(t)
  const { requests, ...actual } = await install()
  assert.deepEqual(actual, { version: '2.0.0', repo, ref: null, resolved: 'jsDelivr ' + stableCommit })
})

for (const [reason, options] of [['GitHub API 不通', { apiOffline: true }], ['默认分支提交清单 404', { missingCommit: true }]]) {
  test(`${reason}：不把仍存在的旧 main 当作默认分支安装`, async t => {
    const install = await fixture(t, options)
    let actual
    try { actual = await install() } catch (error) {
      assert.equal(error.code, 'TAVERN_PLUGIN_INSTALL')
      assert.match(error.message, /ZIP|指定分支/)
      return
    }
    assert.fail('无法确认目标提交时不应安装其他版本：' + JSON.stringify(actual))
  })
}

test('显式提交清单 404 时拒绝换版', async t => {
  const install = await fixture(t, { missingCommit: true })
  await assert.rejects(install(stableCommit), { code: 'TAVERN_PLUGIN_INSTALL', message: /ZIP/ })
})

for (const ref of ['head', 'Head']) {
  test(`显式 /tree/${ref} 区分大小写，安装内容和来源都对应原引用`, async t => {
    const install = await fixture(t)
    const { requests, ...actual } = await install(ref)
    assert.deepEqual(actual, { version: versions[ref], repo, ref, resolved: 'jsDelivr ' + ref }, JSON.stringify({ ...actual, requests }))
  })
}
