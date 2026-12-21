import assert from 'node:assert/strict'
import test from 'node:test'
import { createPresetLibrary } from '../tavern-plugin/lib/domain/preset-library.js'

const path = 'presets/写作.json'
function document() {
  return { prompts: [{ identifier: 'main', name: '正文', role: 'system', content: '写故事', enabled: true, unknown: { retain: 42 } }],
    prompt_order: [{ order: [{ identifier: 'main', enabled: true }] }], unknown: { untouched: true },
    extensions: { regex_scripts: [null, { id: 'same', scriptName: '第一条', findRegex: '旧', replaceString: '新', placement: [2], disabled: false }, { id: 'same', scriptName: '第二条', findRegex: 'A', replaceString: 'B', placement: [2], disabled: true, unknown: 'retain' }] } }
}
function harness() {
  const files = new Map([[path, JSON.stringify(document())]]), state = new Map(), writes = [], warnings = []
  const resources = { absolute: value => '/fixture/' + value, list: async () => [...files.keys()],
    readText: async value => { if (value === 'presets/unreadable.json') throw new Error('fixture unreadable'); return files.get(value) },
    writeWorking: async (value, text) => { writes.push(value); files.set(value, text) },
    importText: async (_kind, prepared) => { const value = 'presets/' + prepared.name; files.set(value, prepared.text); return value } }
  function create() { return createPresetLibrary({ resources, state: {
    readJson: async key => structuredClone(state.get(key)),
    updateJson: async (key, update) => { const next = await update(structuredClone(state.get(key))); if (next !== undefined) state.set(key, structuredClone(next)); return structuredClone(state.get(key)) }
  }, prepareImport: value => value, logger: { warn: (...args) => warnings.push(args) } }) }
  return { create, files, state, writes, warnings }
}

test('共享预设列出可用源文件并读取最新的完整 JSON', async () => {
  const h = harness(), library = h.create()
  h.files.set('presets/native.json', JSON.stringify({ prompts: document().prompts }))
  assert.deepEqual(await library.listForGeneration(), [{ id: path, name: '写作' }])
  const original = await library.readForGeneration(path)
  assert.equal(original.text, h.files.get(path))
  await library.updateEntry(path, 'main#1', { content: '新规则' })
  const updated = await library.readForGeneration(path)
  assert.notEqual(updated.revision, original.revision)
  assert.equal(JSON.parse(updated.text).prompts[0].content, '新规则')
  assert.deepEqual(JSON.parse(updated.text).extensions, document().extensions)
  await assert.rejects(library.readForGeneration('presets/native.json'), /缺少 SillyTavern/)
  await assert.rejects(library.readForGeneration('cards/a.json'))
})

test('新建条目默认进入中段并保留原预设字段', async () => {
  const h = harness(), library = h.create()
  const before = await library.detail(path)
  await library.createEntry(path, { name: '新条目', role: 'assistant', content: '放入中段的新内容', revision: before.revision })
  const saved = JSON.parse(h.files.get(path))
  const created = saved.prompts.at(-1)
  assert.equal(saved.prompts[0].content, '写故事')
  assert.equal(saved.unknown.untouched, true)
  assert.deepEqual(saved.prompts[0].unknown, { retain: 42 })
  assert.match(created.identifier, /^dsh_[a-z0-9]+_[a-z0-9]+$/)
  assert.equal(created.name, '新条目')
  assert.equal(created.role, 'assistant')
  assert.equal(created.content, '放入中段的新内容')
  assert.equal(created.injection_position, 1)
  assert.equal(created.enabled, true)
  assert.deepEqual(saved.prompt_order[0].order.at(-1), { identifier: created.identifier, enabled: true })
  const after = await library.detail(path)
  assert.equal(after.dshPreset.middle.at(-1).content, '放入中段的新内容')
  assert.equal(after.entries.at(-1).sourcePromptIndex, saved.prompts.length - 1)
  await assert.rejects(library.createEntry(path, { name: '旧版本', content: '内容', revision: before.revision }), /预设已变化/)
  await assert.rejects(library.createEntry(path, { name: ' ', content: '内容' }), /条目名称不能为空/)
  await assert.rejects(library.createEntry(path, { name: '空内容', content: '  ' }), /条目内容不能为空/)
})

test('重复正则 ID 和空槽位映射到正确原文位置；编辑保留未知字段', async () => {
  const h = harness(), library = h.create()
  const detail = await library.detail(path)
  assert.deepEqual(detail.extractableRegexScripts.map(r => r.regexKey), ['same#1', 'same#2'])
  assert.equal(detail.extractableRegexScripts[1].edit.disabledPath, '/extensions/regex_scripts/2/disabled')
  await library.updateRegex(path, 'same#2', { enabled: true, replaceString: 'C' })
  await library.updateEntry(path, 'main#1', { content: '新规则' })
  const saved = JSON.parse(h.files.get(path))
  assert.deepEqual(saved.unknown, { untouched: true })
  assert.deepEqual(saved.prompts[0].unknown, { retain: 42 })
  assert.equal(saved.extensions.regex_scripts[2].unknown, 'retain')
  assert.equal(saved.extensions.regex_scripts[1].replaceString, '新')
  assert.equal(saved.extensions.regex_scripts[2].replaceString, 'C')
  assert.equal(saved.extensions.regex_scripts[2].disabled, false)
  assert.equal((await library.export(path)).text, h.files.get(path))
})

test('方案退役后新开的对话被误绑旧方案时，恢复为跟随源预设 (#166)', async () => {
  const h = harness(), library = h.create()
  h.state.set('bypass-plans.json', { plans: [
    { id: 'stale', name: '旧对话 · 角色', source: { presetPath: path } },
    { id: 'orphan', name: '孤立', source: { presetPath: 'presets/deleted.json' } }
  ] })
  await library.updateEntry(path, 'main#1', { content: '新规则' })
  const created = Date.parse('2026-09-30T12:00:00+08:00')
  const chat = { id: 'new', createdAt: created, bypassPlanId: 'stale', runtimePresetPath: '', messages: [{ role: 'assistant', text: '正文' }],
    runtimePresetSnapshot: { planId: 'stale', text: '写故事' } }
  assert.equal(await library.restoreChat(chat), true)
  assert.equal(chat.bypassPlanId, '')
  assert.equal(chat.runtimePresetPath, path)
  assert.equal(chat.runtimePresetSnapshot.presetPath, path)
  assert.ok(JSON.stringify(chat.runtimePresetSnapshot).includes('新规则'))
  assert.deepEqual(chat.messages, [{ role: 'assistant', text: '正文' }])
  assert.equal(await library.restoreChat(chat), false)
  // 方案退役前的对话、源预设已删除的对话保持原样。
  const legacy = { id: 'legacy', createdAt: Date.parse('2026-08-27T12:00:00+08:00'), bypassPlanId: 'stale', runtimePresetSnapshot: { planId: 'stale' } }
  assert.equal(await library.restoreChat(legacy), false)
  const kept = { id: 'kept', createdAt: created, bypassPlanId: 'orphan', runtimePresetSnapshot: { planId: 'orphan' } }
  assert.equal(await library.restoreChat(kept), false)
  assert.equal(kept.bypassPlanId, 'orphan')
})

test('条目跨段与段内移动持久化到预设，重启后运行顺序一致且保留原文', async () => {
  const h = harness(), library = h.create()
  const original = { prompts: [
    { identifier: 'a', content: '甲', unknown: 1 },
    { identifier: 'b', content: '乙', enabled: false },
    { identifier: 'c', content: '丙' }
  ], extensions: { custom: { retain: true } }, dsh_tavern: { other: 42 } }
  h.files.set(path, JSON.stringify(original))
  let preset = await library.detail(path)
  preset = await library.moveEntry(path, 'c#1', 'front', 'a#1', preset.revision)
  assert.deepEqual(preset.dshPreset.front.map(e => e.content), ['丙', '甲', '乙'])
  await library.select(path)
  assert.equal((await library.runtime.fullSnapshot()).front.text, '丙\n\n甲')
  const stale = preset.revision
  preset = await library.moveEntry(path, 'a#1', 'middle', '', preset.revision)
  assert.deepEqual(preset.dshPreset.middle.map(e => e.content), ['甲'])
  await assert.rejects(library.moveEntry(path, 'b#1', 'back', '', stale), /预设已变化/)
  preset = await library.moveEntry(path, 'b#1', 'back', '', preset.revision)
  assert.equal(preset.dshPreset.back[0].enabled, false)
  const saved = JSON.parse(h.files.get(path))
  assert.deepEqual(saved.prompts, original.prompts)
  assert.deepEqual(saved.extensions, original.extensions)
  assert.equal(saved.dsh_tavern.other, 42)
  const restored = h.create()
  await restored.select(path)
  const snapshot = await restored.runtime.fullSnapshot()
  assert.equal(snapshot.front.text, '丙')
  assert.equal(snapshot.middle.text, '甲')
  assert.equal(snapshot.back.text, '')
  assert.deepEqual((await restored.detail(path)).dshPreset.back.map(e => e.content), ['乙'])
})
