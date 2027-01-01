import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { validateLauncherStorage } from '../tavern-plugin/packages/dsh-tavern/lib/state.mjs'

function mockInstall(root, host, version) {
  const home = join(root, `home-${host}-${version}`)
  const install = join(root, `install-${host}-${version}`)
  const isMac = process.platform === 'darwin'
  const executable = join(install, isMac ? 'DSH.app' : 'DSH.exe')
  const appDir = join(isMac ? join(executable, 'Contents', 'Resources') : join(install, 'resources'), 'app')
  const runtimeDir = host === 'next' ? appDir : join(appDir, 'dsh')
  const bootDir = join(runtimeDir, 'node_modules', '@deepseek-ai', 'dsh-app-boot')
  const storages = join(home, 'profile-data', 'tavern', 'storages')
  mkdirSync(storages, { recursive: true })
  mkdirSync(bootDir, { recursive: true })
  writeFileSync(join(appDir, 'package.json'), JSON.stringify({
    name: host === 'next' ? 'dsh-desktop-next' : '@deepseek-ai/dsh-desktop',
  }))
  writeFileSync(join(bootDir, 'package.json'), JSON.stringify({ version }))
  return { paths: { home, host }, executable, workspace: join(storages, 'workspace.json') }
}

test('desktop and NEXT launcher activation follows the storage format across DSH versions', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dsh-launcher-preview-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const host of ['desktop', 'next']) {
    for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.1-alpha.1', '0.4.1-alpha.2', '0.4.0', '0.5.0-alpha.1']) {
      const { paths, executable, workspace } = mockInstall(root, host, version)
      const activate = () => validateLauncherStorage(paths, 'tavern', executable)
      assert.doesNotThrow(activate)
      writeFileSync(workspace, '{"version":3}')
      assert.doesNotThrow(activate)
      writeFileSync(workspace, '{"version":2}')
      assert.throws(activate, {
        code: 'STORAGE_UPGRADE_REQUIRES_TRANSACTION',
        preventRelaunch: true,
      })
      assert.equal(readFileSync(workspace, 'utf8'), '{"version":2}')
    }

    const { paths, executable, workspace } = mockInstall(root, host, '0.3.0-rc.4')
    const activate = () => validateLauncherStorage(paths, 'tavern', executable)
    writeFileSync(workspace, '{"version":2}')
    assert.doesNotThrow(activate)
    writeFileSync(workspace, '{"version":3}')
    assert.throws(activate, {
      code: 'STORAGE_V3_DOWNGRADE_BLOCKED',
      preventRelaunch: true,
    })
    assert.equal(readFileSync(workspace, 'utf8'), '{"version":3}')
  }
})
