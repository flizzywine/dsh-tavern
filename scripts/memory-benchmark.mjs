#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir, release, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'

const execute = promisify(execFile)
const { values: args } = parseArgs({ options: {
  out: { type: 'string', default: 'memory-result.json' },
  repeats: { type: 'string', default: '3' },
  scenario: { type: 'string', multiple: true },
  control: { type: 'string' }
} })
const names = ['longSave', 'sessionSwitch', 'disconnect', 'attachmentSearch', 'images', 'browserPages']
const selected = args.scenario ?? names
const repeats = Number(args.repeats)
assert.ok(Number.isInteger(repeats) && repeats >= 1 && repeats <= 9, 'Expected 1–9 repeats')
assert.ok(new Set(selected).size === selected.length && selected.every(name => names.includes(name)), 'Unknown or duplicate scenario')
assert.ok(!args.control || args.control === 'retain-candidates', 'Unknown control')
const boot = resolve(process.env.DSH_BOOT_MODULE ?? join(homedir(), '.dsh-tavern/runtime/lib/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js'))
const host = JSON.parse(await readFile(join(dirname(boot), '../../dsh/package.json'), 'utf8')).version
const root = await mkdtemp(join(tmpdir(), 'dsh-memory-results-'))
const script = fileURLToPath(new URL('./memory-benchmark/measure.mjs', import.meta.url))
const preload = fileURLToPath(new URL('../tests/fixtures/host-runtime-preload.mjs', import.meta.url))
const report = {
  schema: 1,
  revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  environment: {
    platform: process.platform, arch: process.arch, kernel: release(), node: process.version, host,
    image: process.env.ImageOS ?? 'local'
  },
  control: args.control ?? null,
  repeats,
  scenarios: {}
}
const started = performance.now()
try {
  // Sequential isolated processes keep memory pressure from other scenarios out of each sample.
  for (const name of selected) {
    const runs = report.scenarios[name] = []
    for (let index = 0; index < repeats; index++) {
      const output = join(root, name + '.json')
      await rm(output, { force: true })
      // Only forward settings required to launch the toolchain. User provider credentials,
      // profiles, and NODE_OPTIONS cannot reach the synthetic fixture.
      const env = Object.fromEntries(['PATH', 'LANG', 'LC_ALL', 'TMPDIR', 'PLAYWRIGHT_BROWSERS_PATH']
        .filter(key => process.env[key]).map(key => [key, process.env[key]]))
      try {
        await execute(process.execPath, ['--expose-gc', '--import', preload, script, name, output, args.control ?? ''], {
          env: { ...env, HOME: root, DSH_BOOT_MODULE: boot,
            PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(),
              process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright') },
          timeout: 180000, killSignal: 'SIGKILL'
        })
      } catch (error) {
        throw new Error(name + ' failed: ' + (error.stderr || error.message), { cause: error })
      }
      const row = JSON.parse(await readFile(output, 'utf8'))
      if (row.browser) report.environment.browser = row.browser
      runs.push(row)
      console.log(name + ' ' + (index + 1) + '/' + repeats + ' ' + row.durationMs + ' ms')
    }
  }
  report.status = 'complete'
} catch (error) {
  report.status = 'error'
  report.error = error.message
  console.error(error.message)
  process.exitCode = 1
} finally {
  report.durationMs = Math.round(performance.now() - started)
  try { await writeFile(args.out, JSON.stringify(report, null, 2) + '\n') }
  finally { await rm(root, { recursive: true, force: true }) }
}
