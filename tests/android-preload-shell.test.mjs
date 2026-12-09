import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const preload = fileURLToPath(new URL('../android/native/shims/android-preload.cjs', import.meta.url))

// APK 里没有 bash：DSH 的 bash 工具执行 `bash -c` 时应落到系统 sh，卡片 Agent 仍能删文件。
test('android preload runs bash tool commands with the system shell when bash is absent', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'preload-shell-'))
  try {
    const bin = path.join(dir, 'bin')
    mkdirSync(bin)
    symlinkSync(spawnSync('sh', ['-c', 'command -v rm'], { encoding: 'utf8' }).stdout.trim(), path.join(bin, 'rm'))
    const target = path.join(dir, 'card.json')
    writeFileSync(target, '{}')
    const probe = `const r=require('node:child_process').spawnSync('bash',['--noprofile','--norc','-c',process.argv[1]],{env:{PATH:${JSON.stringify(bin)}},encoding:'utf8'});process.stdout.write(JSON.stringify({status:r.status,out:r.stdout}))`
    const out = spawnSync(process.execPath, ['--require', preload, '-e', probe, `rm ${JSON.stringify(target)} && echo ok`], {
      env: { ...process.env, DSH_ANDROID_SHELL: '/bin/sh' }, encoding: 'utf8'
    })
    assert.deepEqual(JSON.parse(out.stdout), { status: 0, out: 'ok\n' })
    assert.equal(existsSync(target), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// WITH_AGY=1 时，agy 二进制通过 libgld.so --library-path <dir> <libagy_bin.so> 拉起，并隔离 bionic LD_* 环境。
test('android preload rewrites agy spawn and promisified execFile through glibc loader', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'preload-agy-'))
  try {
    const loader = path.join(dir, 'libgld.so')
    const agyBin = path.join(dir, 'libagy_bin.so')
    const ca = path.join(dir, 'cacert.pem')
    writeFileSync(loader, `#!/bin/sh\nprintf '%s|%s|%s|%s|%s|%s|%s\\n' "$*" "$LD_PRELOAD" "$LD_LIBRARY_PATH" "$GODEBUG" "$GLIBC_TUNABLES" "$SSL_CERT_FILE" "$SSH_CONNECTION"\n`, { mode: 0o755 })
    writeFileSync(agyBin, '', { mode: 0o755 })
    writeFileSync(ca, '')
    const probe = `
      const cp = require('node:child_process');
      const u = require('node:util');
      const sync = cp.spawnSync(process.env.DSH_AGY_BIN, ['--version'], {
        env: { ...process.env, LD_PRELOAD: '/bad.so', LD_LIBRARY_PATH: '/bad' },
        encoding: 'utf8'
      });
      u.promisify(cp.execFile)(process.env.DSH_AGY_BIN, ['--help']).then((res) => {
        process.stdout.write(JSON.stringify({ sync: sync.stdout.trim(), prom: res.stdout.trim() }));
      });
    `
    const out = spawnSync(process.execPath, ['--require', preload, '-e', probe], {
      env: {
        ...process.env,
        DSH_ANDROID_SHELL: '/bin/sh',
        DSH_AGY_BIN: agyBin,
        DSH_ANDROID_AGY_LOADER: loader,
        DSH_ANDROID_AGY_BIN: agyBin,
        DSH_ANDROID_AGY_CA: ca,
      },
      encoding: 'utf8',
    })
    assert.equal(out.status, 0, out.stderr)
    const parsed = JSON.parse(out.stdout)
    assert.equal(parsed.sync, `--library-path ${dir} ${agyBin} --version|||netdns=cgo|glibc.pthread.rseq=0|${ca}|127.0.0.1 0 127.0.0.1 0`)
    assert.equal(parsed.prom, `--library-path ${dir} ${agyBin} --help|||netdns=cgo|glibc.pthread.rseq=0|${ca}|127.0.0.1 0 127.0.0.1 0`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
