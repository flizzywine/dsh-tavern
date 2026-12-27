import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

for (const profile of ['fresh', 'legacy']) test('Workshop bindings affect the current save and the card default in a ' + profile + ' profile', async t => {
  const home = await mkdtemp(join(tmpdir(), 'workshop-world-info-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./fixtures/workshop-world-info.mjs', import.meta.url)), profile], {
    env: { ...process.env, DSH_HOME: home }, encoding: 'utf8', timeout: 30000,
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr + result.stdout)
})
