import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'

const execute = promisify(execFile)
const library = new URL('../tavern-plugin/packages/dsh-tavern/lib/', import.meta.url)
const proxyKeys = /^(https?_proxy|all_proxy|no_proxy|node_use_env_proxy|node_options)$/i

async function runInstaller(t, setup, env = {}) {
  const root = await mkdtemp(join(tmpdir(), 'tavern-launcher-download-'))
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  const pending = join(root, 'install-pending')
  const runtime = join(pending, 'runtime')
  await mkdir(pending)
  await cp(library, runtime, { recursive: true })
  const job = join(pending, 'request.json')
  await writeFile(job, JSON.stringify({ mode: 'install', host: 'desktop', stateDir: root, home: root, pids: [0, 0], stamp: 'test' }))
  const runner = join(root, 'run.mjs')
  await writeFile(runner, `${setup}
    const { runSwitchJob } = await import(${JSON.stringify(pathToFileURL(join(runtime, 'worker.mjs')).href)})
    console.log(await runSwitchJob(${JSON.stringify(job)}))
  `)
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !proxyKeys.test(key)))
  const { stdout } = await execute(process.execPath, [runner], { env: { ...clean, ...env }, timeout: 30000 })
  return {
    code: Number(stdout.trim()),
    result: JSON.parse(await readFile(join(root, 'last-result.json'), 'utf8')),
    log: await readFile(join(root, 'last-run.log'), 'utf8'),
    transcript: await readFile(join(root, 'last-run.log.out'), 'utf8'),
  }
}

test('detached installer uses system proxy, logs sanitized causes and executes the first compatible mirror', async t => {
  const result = await runInstaller(t, `
    import assert from 'node:assert/strict'
    import childProcess from 'node:child_process'
    import http from 'node:http'
    import { syncBuiltinESMExports } from 'node:module'
    childProcess.execFileSync = (command, args) => {
      if (command === 'reg') return '    ProxyEnable    REG_DWORD    0x1\\n    ProxyServer    REG_SZ    127.0.0.1:7890\\n'
      if (command === 'scutil') return '  HTTPEnable : 1\\n  HTTPProxy : 127.0.0.1\\n  HTTPPort : 7890\\n'
      if (command === 'gsettings') return args.at(-1) === 'mode' ? "'manual'" : args.at(-1) === 'host' ? "'127.0.0.1'" : '7890'
      throw new Error('unexpected system proxy query')
    }
    syncBuiltinESMExports()
    let proxyActive = false
    http.setGlobalProxyFromEnv = ({ HTTPS_PROXY }) => {
      assert.equal(HTTPS_PROXY, 'http://127.0.0.1:7890')
      proxyActive = true
      return () => { proxyActive = false }
    }
    globalThis.fetch = async source => {
      assert.equal(proxyActive, true)
      assert.equal(process.env.HTTPS_PROXY, undefined)
      const host = new URL(source).hostname
      if (host === 'cdn.jsdelivr.net') {
        const reasons = ['ENOTFOUND', 'ECONNRESET'].map(code => Object.assign(new Error('http://user:secret@proxy.test'), { code }))
        throw new TypeError('fetch failed', { cause: new AggregateError(reasons) })
      }
      if (host === 'raw.githubusercontent.com') return new Response('unavailable', { status: 503 })
      if (host === 'fastly.jsdelivr.net') return new Response('old script')
      assert.equal(host, 'gcore.jsdelivr.net')
      return new Response(process.platform === 'win32'
        ? '# DSH_TAVERN_INSTALL_INACTIVE\\nWrite-Output $env:HTTPS_PROXY'
        : '# DSH_TAVERN_INSTALL_INACTIVE\\nprintf "%s\\\\n" "$HTTPS_PROXY"')
    }
  `)
  assert.equal(result.code, 0, result.log)
  assert.equal(result.result.status, 'succeeded')
  assert.match(result.log, /cdn\.jsdelivr\.net.*ENOTFOUND.*ECONNRESET/)
  assert.match(result.log, /raw\.githubusercontent\.com.*HTTP 503/)
  assert.match(result.log, /fastly\.jsdelivr\.net.*安装脚本尚未同步/)
  assert.match(result.log, /gcore\.jsdelivr\.net.*下载酒馆安装脚本/)
  assert.doesNotMatch(result.log, /user:secret/)
  assert.equal(result.transcript.trim(), 'http://127.0.0.1:7890')
})

test('older runtimes use curl through the explicit proxy and report proxy HTTP errors', async t => {
  const requests = []
  const proxy = createServer()
  proxy.on('connect', (request, socket) => {
    requests.push(request.url)
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
  })
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => { proxy.closeAllConnections(); proxy.close(resolve) }))
  const result = await runInstaller(t, `
    import http from 'node:http'
    http.setGlobalProxyFromEnv = undefined
  `, { HTTPS_PROXY: `http://user:secret@127.0.0.1:${proxy.address().port}` })
  assert.equal(result.code, 1)
  assert.match(result.result.message, /无法获取可用的酒馆安装脚本.*复制诊断日志/)
  assert.deepEqual(requests, ['raw.githubusercontent.com:443', 'flizzywine.github.io:443', 'cdn.jsdelivr.net:443', 'fastly.jsdelivr.net:443', 'gcore.jsdelivr.net:443'])
  assert.equal(result.log.match(/HTTP 407/g)?.length, 4)
  assert.doesNotMatch(result.log, /secret/)
  assert.equal(result.transcript, '')
})

test('installer-download fetches raw.githubusercontent.com from runtime-archive-main and worker surfaces failure tail', async t => {
  const downloadSource = await readFile(new URL('../tavern-plugin/packages/dsh-tavern/lib/installer-download.mjs', import.meta.url), 'utf8')
  assert.match(downloadSource, /raw\.githubusercontent\.com\/\$\{REPOSITORY\}\/runtime-archive-main\//)
  const result = await runInstaller(t, `
    globalThis.fetch = async url => {
      if (String(url).endsWith('install.ps1')) {
        return new Response('\\uFEFF# DSH_TAVERN_INSTALL_INACTIVE\\nWrite-Output "DSH_STATUS installing"\\n[Console]::Error.WriteLine("FATAL: EACCES permission denied on /app/node_modules")\\nexit 42\\n', { status: 200 })
      }
      if (String(url).endsWith('install.sh')) {
        return new Response('\\uFEFF#!/bin/sh\\n# DSH_TAVERN_INSTALL_INACTIVE\\necho "DSH_STATUS installing"\\necho "FATAL: EACCES permission denied on /app/node_modules" >&2\\nexit 42\\n', { status: 200 })
      }
      return new Response('', { status: 404 })
    }
  `)
  assert.equal(result.code, 1)
  assert.match(result.result.message, /42/)
  assert.match(result.result.message, /EACCES permission denied/)
})

test('installer-download honors DSH_TAVERN_UPDATE_SOURCE=github (skips CDN) and uses dist pointer on CDN fallback', async t => {
  const githubOnly = await runInstaller(t, `
    const seen = []
    globalThis.fetch = async url => {
      seen.push(String(url))
      return new Response('unavailable', { status: 503 })
    }
    process.on('beforeExit', () => {
      if (seen.some(u => u.includes('jsdelivr') || u.includes('github.io'))) {
        throw new Error('unexpected CDN or pointer call: ' + seen.join(', '))
      }
    })
  `, { DSH_TAVERN_UPDATE_SOURCE: 'github' })
  assert.equal(githubOnly.code, 1)
  assert.match(githubOnly.result.message, /GitHub 直连获取安装脚本失败/)

  const distCommit = 'c'.repeat(40)
  const pinnedFallback = await runInstaller(t, `
    globalThis.fetch = async url => {
      const href = String(url)
      if (href.includes('raw.githubusercontent.com')) return new Response('blocked', { status: 503 })
      if (href.includes('dist-latest.json')) return Response.json({ distCommit: ${JSON.stringify(distCommit)} })
      if (href.includes('@' + ${JSON.stringify(distCommit)} + '/')) {
        return new Response(process.platform === 'win32'
          ? '# DSH_TAVERN_INSTALL_INACTIVE\\nWrite-Output "pinned-ok"'
          : '# DSH_TAVERN_INSTALL_INACTIVE\\necho "pinned-ok"')
      }
      throw new Error('should not fall back to mutable branch when pinned CDN succeeds: ' + href)
    }
  `)
  assert.equal(pinnedFallback.code, 0, pinnedFallback.log)
  assert.equal(pinnedFallback.transcript.trim(), 'pinned-ok')
})
