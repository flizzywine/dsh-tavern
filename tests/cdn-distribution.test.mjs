import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import { parse } from 'yaml'
import { CDN_ENTRYPOINTS, stageCdnEntrypoints } from '../.github/scripts/stage-cdn-entrypoints.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const workflow = parse(await readFile(path.join(root, '.github/workflows/publish-runtime-manifest.yml'), 'utf8'))

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'tavern-cdn-dist-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const source = path.join(directory, 'source')
  const files = []
  for (const file of CDN_ENTRYPOINTS.filter(file => file !== 'dsh-tavern-runtime.json')) {
    const bytes = Buffer.from(file === 'install.ps1' ? '# 安装脚本\n' : '#!/bin/sh\n# 安装脚本\n')
    await mkdir(path.dirname(path.join(source, file)), { recursive: true })
    await writeFile(path.join(source, file), bytes)
    files.push({ path: file, size: bytes.length, sha256: hash(bytes) })
  }
  await writeFile(path.join(source, 'dsh-tavern-runtime.json'), JSON.stringify({ revision: 'a'.repeat(40), files }))
  return { directory, source }
}

test('CDN 发布只更新分发分支，清单固定引用上一提交的 ZIP，并保留匹配的入口', { skip: process.platform === 'win32' }, async t => {
  const { directory, source } = await fixture(t)
  const remote = path.join(directory, 'origin.git')
  const temporary = path.join(directory, 'runner')
  await mkdir(temporary)
  const git = (...args) => execFileSync('git', args, { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  await mkdir(path.join(source, '.github/scripts'), { recursive: true })
  for (const file of ['check-runtime-archive.mjs', 'attach-runtime-archive.mjs', 'stage-cdn-entrypoints.mjs']) {
    await writeFile(path.join(source, '.github/scripts', file), await readFile(path.join(root, '.github/scripts', file)))
  }
  await writeFile(path.join(source, 'development-only.txt'), 'must not enter CDN branch')
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('add', '.')
  git('commit', '-qm', 'source fixture')
  const revision = git('rev-parse', 'HEAD')
  const initial = JSON.parse(await readFile(path.join(source, 'dsh-tavern-runtime.json')))
  initial.revision = revision
  initial.releaseSequence = 100
  git('init', '--bare', '-q', remote)
  git('remote', 'add', 'origin', remote)
  git('push', '-q', 'origin', 'main')
  const checkout = path.join(directory, 'checkout')
  git('clone', '-q', '--branch', 'main', '--depth', '1', pathToFileURL(remote).href, checkout)
  assert.equal(git('-C', checkout, 'rev-parse', '--is-shallow-repository'), 'true')
  await writeFile(path.join(checkout, 'dsh-tavern-runtime.json'), JSON.stringify(initial))
  const output = path.join(temporary, 'github-output')
  for (const name of ['Build runtime archive', 'Publish runtime archive']) {
    const step = workflow.jobs.publish.steps.find(step => step.name === name)
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
      cwd: checkout, encoding: 'utf8', timeout: 15000,
      env: { ...process.env, RUNNER_TEMP: temporary, GITHUB_REF_NAME: 'main', GITHUB_WORKSPACE: checkout, GITHUB_OUTPUT: output },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }
  const distribution = git('--git-dir', remote, 'rev-parse', 'runtime-archive-main')
  const manifest = JSON.parse(git('--git-dir', remote, 'show', distribution + ':dsh-tavern-runtime.json'))
  assert.equal(git('--git-dir', remote, 'rev-parse', 'main'), revision)
  assert.equal(await readFile(output, 'utf8'), `published=true\ndist_commit=${distribution}\n`)
  assert.equal(manifest.revision, revision)
  assert.equal(manifest.releaseSequence, 100)
  assert.equal(git('--git-dir', remote, 'rev-parse', distribution + '^'), manifest.archive.commit)
  assert.deepEqual(git('--git-dir', remote, 'ls-tree', '-r', '--name-only', distribution).split('\n').sort(), [...CDN_ENTRYPOINTS, 'runtime.zip'].sort())
  assert.equal(git('--git-dir', remote, 'ls-tree', '-r', '--name-only', manifest.archive.commit), 'runtime.zip')
  const archive = execFileSync('git', ['--git-dir', remote, 'show', manifest.archive.commit + ':runtime.zip'])
  assert.equal(manifest.archive.sha256, hash(archive))
  assert.equal(manifest.archive.size, archive.length)
  for (const file of CDN_ENTRYPOINTS.filter(file => file !== 'dsh-tavern-runtime.json')) {
    const bytes = execFileSync('git', ['--git-dir', remote, 'show', distribution + ':' + file])
    assert.deepEqual(bytes, await readFile(path.join(source, file)))
    assert.equal(manifest.files.find(entry => entry.path === file).sha256, hash(bytes))
  }
})

test('分发保留并发发布的顺序，并在 Git 远端读取超时后重试', { skip: process.platform === 'win32' }, async t => {
  const { directory, source } = await fixture(t)
  const remote = path.join(directory, 'origin.git')
  const temporary = path.join(directory, 'runner')
  await mkdir(temporary)
  const git = (...args) => execFileSync('git', args, { cwd: source, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  const runStep = (cwd, name, env = {}) => {
    const step = workflow.jobs.publish.steps.find(step => step.name === name)
    execFileSync('bash', ['-e', '-o', 'pipefail', '-c', step.run], {
      cwd, encoding: 'utf8', timeout: 15000,
      env: { ...process.env, RUNNER_TEMP: temporary, GITHUB_REF_NAME: 'main', GITHUB_WORKSPACE: cwd,
        GITHUB_OUTPUT: path.join(temporary, path.basename(cwd) + '.output'), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  }
  await mkdir(path.join(source, '.github/scripts'), { recursive: true })
  for (const file of ['check-runtime-archive.mjs', 'attach-runtime-archive.mjs', 'stage-cdn-entrypoints.mjs']) {
    await writeFile(path.join(source, '.github/scripts', file), await readFile(path.join(root, '.github/scripts', file)))
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  git('add', '.')
  git('commit', '-qm', 'source fixture')
  const revision = git('rev-parse', 'HEAD')
  const initial = JSON.parse(await readFile(path.join(source, 'dsh-tavern-runtime.json')))
  initial.revision = revision
  initial.releaseSequence = 200
  git('init', '--bare', '-q', remote)
  git('remote', 'add', 'origin', remote)
  git('push', '-q', 'origin', 'main')

  const checkout = path.join(directory, 'checkout-race')
  git('clone', '-q', '--branch', 'main', '--depth', '1', pathToFileURL(remote).href, checkout)
  await writeFile(path.join(checkout, 'dsh-tavern-runtime.json'), JSON.stringify(initial))
  runStep(checkout, 'Build runtime archive')
  await writeFile(path.join(source, 'AGENTS.md'), '# concurrent doc commit\n')
  git('add', 'AGENTS.md')
  git('commit', '-qm', 'docs: concurrent push')
  git('push', '-q', 'origin', 'main')
  const sourceHead = git('rev-parse', 'HEAD')

  runStep(checkout, 'Publish runtime archive')
  assert.equal(git('--git-dir', remote, 'rev-parse', 'main'), sourceHead)
  const distribution = git('--git-dir', remote, 'rev-parse', 'runtime-archive-main')
  const distManifest = JSON.parse(git('--git-dir', remote, 'show', distribution + ':dsh-tavern-runtime.json'))
  assert.equal(distManifest.releaseSequence, 200)

  const staleCheckout = path.join(directory, 'checkout-stale')
  git('clone', '-q', '--branch', 'main', '--depth', '1', pathToFileURL(remote).href, staleCheckout)
  const older = { ...initial, releaseSequence: 199 }
  await writeFile(path.join(staleCheckout, 'dsh-tavern-runtime.json'), JSON.stringify(older))
  runStep(staleCheckout, 'Build runtime archive')
  runStep(staleCheckout, 'Publish runtime archive')
  assert.equal(git('--git-dir', remote, 'rev-parse', 'runtime-archive-main'), distribution)
  assert.equal(git('--git-dir', remote, 'rev-parse', 'main'), sourceHead)
  await assert.rejects(readFile(path.join(temporary, 'checkout-stale.output')), { code: 'ENOENT' })

  const freshCheckout = path.join(directory, 'checkout-fresh')
  git('clone', '-q', '--branch', 'main', '--depth', '1', pathToFileURL(remote).href, freshCheckout)
  const newer = { ...initial, revision: sourceHead, releaseSequence: 201 }
  await writeFile(path.join(freshCheckout, 'dsh-tavern-runtime.json'), JSON.stringify(newer))
  runStep(freshCheckout, 'Build runtime archive')
  const gitFailures = path.join(directory, 'git-failures.sh')
  const gitCalls = path.join(directory, 'git-calls')
  await writeFile(gitFailures, `
git() {
  case "$1" in
    ls-remote|fetch|push)
      printf '%s\\n' "$1" >> "$GIT_CALLS"
      ;;
  esac
  case "$1" in
    ls-remote|fetch)
      if [ ! -f "$RUNNER_TEMP/$1-failed" ]; then
        touch "$RUNNER_TEMP/$1-failed"
        echo "fatal: SSL connection timeout" >&2
        return 128
      fi
      ;;
  esac
  command git "$@"
}
`)
  runStep(freshCheckout, 'Publish runtime archive', { BASH_ENV: gitFailures, GIT_CALLS: gitCalls })
  assert.deepEqual((await readFile(gitCalls, 'utf8')).trim().split('\n'), [
    'ls-remote',
    'ls-remote', 'fetch',
    'ls-remote', 'fetch', 'push',
  ])
  const updatedDistribution = git('--git-dir', remote, 'rev-parse', 'runtime-archive-main')
  const updatedManifest = JSON.parse(git('--git-dir', remote, 'show', updatedDistribution + ':dsh-tavern-runtime.json'))
  assert.notEqual(updatedDistribution, distribution)
  assert.equal(updatedManifest.releaseSequence, 201)
  assert.equal(updatedManifest.revision, sourceHead)
  assert.equal(git('--git-dir', remote, 'rev-parse', 'main'), sourceHead)
  assert.equal(await readFile(path.join(temporary, 'checkout-fresh.output'), 'utf8'), `published=true\ndist_commit=${updatedDistribution}\n`)
})

test('发布前拒绝 ZIP 或安装入口与清单不一致', async t => {
  const { directory, source } = await fixture(t)
  const destination = path.join(directory, 'distribution')
  await mkdir(destination)
  const bytes = Buffer.from('archive fixture')
  await writeFile(path.join(destination, 'runtime.zip'), bytes)
  const manifestFile = path.join(source, 'dsh-tavern-runtime.json')
  const manifest = JSON.parse(await readFile(manifestFile))
  manifest.archive = { commit: 'b'.repeat(40), path: 'runtime.zip', size: bytes.length, sha256: hash(bytes) }
  await writeFile(manifestFile, JSON.stringify(manifest))
  assert.ok(await stageCdnEntrypoints(source, destination) < 50_000_000)
  await writeFile(path.join(destination, 'runtime.zip'), 'damaged')
  await assert.rejects(stageCdnEntrypoints(source, destination), /archive does not match/)
  await writeFile(path.join(destination, 'runtime.zip'), bytes)
  await writeFile(path.join(source, 'install.sh'), 'stale installer')
  await assert.rejects(stageCdnEntrypoints(source, destination), /entry point does not match.*install.sh/)
})
