import test from 'node:test'
import assert from 'node:assert/strict'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { contextCompactionPolicy } from '../tavern-plugin/lib/domain/auto-compaction.js'

test('legacy flat compaction settings migrate to matching foreground and background policies', () => {
  const settings = presentTavernSettings({
    contextCompaction: { mode: 'rounds', rounds: 35, percent: 70, retainRounds: 4, revision: 12 },
  }, {})
  assert.deepEqual(settings.contextCompaction, {
    foreground: { mode: 'rounds', rounds: 35, percent: 70, retainRounds: 4, revision: 12 },
    background: { mode: 'rounds', rounds: 35, percent: 70, revision: 12 },
  })
})

test('off is a valid single-side mode and missing sides use defaults', () => {
  assert.deepEqual(contextCompactionPolicy({ foreground: { mode: 'off' } }), {
    foreground: { mode: 'off', rounds: 20, percent: 80, retainRounds: 10, revision: 0 },
    background: { mode: 'manual', rounds: 20, percent: 80, revision: 0 },
  })
  assert.throws(() => contextCompactionPolicy({ foreground: { mode: 'never' } }), /有效的上下文压缩模式/)
})

test('changing one side keeps the other side revision and baseline key intact', async () => {
  const initial = applyTavernSettingsPatch({}, { contextCompaction: { mode: 'rounds', rounds: 20, percent: 80, retainRounds: 10 } })
  const foregroundRevision = initial.contextCompaction.foreground.revision
  const backgroundRevision = initial.contextCompaction.background.revision
  const same = applyTavernSettingsPatch(initial, { contextCompaction: { foreground: { mode: 'rounds', rounds: 20, percent: 80, retainRounds: 10 } } })
  assert.equal(same.contextCompaction.foreground.revision, foregroundRevision)
  assert.equal(same.contextCompaction.background.revision, backgroundRevision)
  const changed = applyTavernSettingsPatch(initial, { contextCompaction: { background: { mode: 'percent', rounds: 20, percent: 65 } } })
  assert.equal(changed.contextCompaction.foreground.revision, foregroundRevision)
  assert.ok(changed.contextCompaction.background.revision > backgroundRevision)
  assert.equal(changed.contextCompaction.foreground.mode, 'rounds')
  assert.equal(changed.contextCompaction.background.mode, 'percent')
  assert.equal(changed.contextCompaction.background.percent, 65)
  assert.equal(Object.hasOwn(changed.contextCompaction.background, 'retainRounds'), false)
})

test('legacy patch updates both sides and rejects invalid off/rounds/percent values', () => {
  const updated = applyTavernSettingsPatch({}, { contextCompaction: { mode: 'off', rounds: 20, percent: 80, retainRounds: 10 } })
  assert.equal(updated.contextCompaction.foreground.mode, 'off')
  assert.equal(updated.contextCompaction.background.mode, 'off')
  assert.equal(updated.contextCompaction.background.revision, updated.contextCompaction.foreground.revision)
  assert.throws(() => applyTavernSettingsPatch({}, { contextCompaction: { foreground: { mode: 'rounds', rounds: 0, percent: 80 } } }), /轮数/)
  assert.throws(() => applyTavernSettingsPatch({}, { contextCompaction: { background: { mode: 'percent', rounds: 20, percent: 5 } } }), /比例/)
})
