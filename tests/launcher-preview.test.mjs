import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { validateLauncherStorage } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'

const { previewDshVersions } = JSON.parse(readFileSync(new URL('../config/dsh-compatibility.json', import.meta.url), 'utf8'))

function mockInstall(root, version) {
  const tmp = join(root, `home-${version}`)
  const install = join(root, `install-${version}`)
  const isMac = process.platform === 'darwin'
  const executable = join(install, isMac ? 'DSH.app' : 'DSH.exe')
  const appDir = join(isMac ? join(executable, 'Contents', 'Resources') : join(install, 'resources'), 'app')
  const bootDir = join(appDir, 'dsh', 'node_modules', '@deepseek-ai', 'dsh-app-boot')
  mkdirSync(tmp, { recursive: true })
  mkdirSync(bootDir, { recursive: true })
  writeFileSync(join(appDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-desktop' }))
  writeFileSync(join(bootDir, 'package.json'), JSON.stringify({ version }))
  return { tmp, executable }
}

test('desktop launcher 0.4 preview versions match config', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-launcher-preview-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  assert.deepEqual(previewDshVersions, ['0.4.0-alpha.1', '0.4.0-alpha.2', '0.4.0-rc.1'])
  for (const version of previewDshVersions) {
    const { tmp, executable } = mockInstall(root, version)
    assert.doesNotThrow(() => validateLauncherStorage({ home: tmp, host: 'desktop' }, 'tavern', executable))
  }
  for (const version of ['0.4.0-alpha.3', '0.4.0']) {
    const { tmp, executable } = mockInstall(root, version)
    assert.throws(() => validateLauncherStorage({ home: tmp, host: 'desktop' }, 'tavern', executable), {
      code: 'unsupported-host-preview',
      preventRelaunch: true,
    })
  }
})
