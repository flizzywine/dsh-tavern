import assert from 'node:assert/strict'
import test from 'node:test'

import { activeCardPersonaText, applyCardPersonaChange, presentCardPersonas } from '../tavern-plugin/lib/domain/card-personas.js'

const change = (document, value) => applyCardPersonaChange(structuredClone(document), value)
const view = document => presentCardPersonas(document)

test('默认仅保留空白，不带内置性格；旧内置选中项回退为空白', () => {
  assert.deepEqual(view({}), { activeId: '', items: [] })
  assert.equal(activeCardPersonaText({}), '')
  const legacy = { cardPersonas: { activeId: 'builtin:zhumi', custom: [{ id: 'custom-1', name: '我的性格', text: '自定义设定' }], builtins: { zhumi: { name: '改名' } } } }
  assert.deepEqual(view(legacy), { activeId: '', items: [{ id: 'custom-1', name: '我的性格', text: '自定义设定' }] })
  assert.equal(activeCardPersonaText(legacy), '')
})

test('新建、保存、复制、重命名、切换空白与删除自建性格', () => {
  let document = change({}, { action: 'create', name: '我的' })
  const created = view(document).activeId
  assert.equal(view(document).items.find(item => item.id === created).text, '')
  document = change(document, { action: 'save', id: created, text: '我的设定' })
  assert.equal(activeCardPersonaText(document), '我的设定')
  document = change(document, { action: 'duplicate', id: created, name: '我的' })
  const copy = view(document).activeId
  assert.deepEqual(view(document).items.map(item => [item.name, item.text]), [['我的', '我的设定'], ['我的 (2)', '我的设定']])
  document = change(document, { action: 'rename', id: copy, name: '严肃编辑' })
  assert.deepEqual(view(document).items.map(item => item.name), ['我的', '严肃编辑'])
  document = change(document, { action: 'select', id: '' })
  assert.equal(view(document).activeId, '')
  assert.equal(activeCardPersonaText(document), '')
  document = change(document, { action: 'select', id: copy })
  assert.equal(activeCardPersonaText(document), '我的设定')
  document = change(document, { action: 'delete', id: copy })
  assert.equal(view(document).activeId, '')
  assert.deepEqual(view(document).items.map(item => item.name), ['我的'])
  assert.throws(() => change(document, { action: 'select', id: copy }), /性格不存在/)
  assert.throws(() => change(document, { action: 'create', name: ' ' }), /性格名称/)
})

test('旧版保存在系统提示词方案里的卡片 Agent 系统指令迁移为自定义性格', () => {
  const old = {
    promptOverrides: { 'card-system': ' 旧设定 ', story: '正文' },
    promptSets: [{ id: 'default', name: '默认方案' }, { id: 'b', name: '方案二', promptOverrides: { 'card-system': '另一套' } }, { id: 'c', name: '方案三', promptOverrides: { 'card-system': '旧设定' } }]
  }
  const library = view(old)
  assert.deepEqual(library.items.map(item => [item.name, item.text]), [['我的性格', '旧设定'], ['方案二的性格', '另一套']])
  assert.equal(activeCardPersonaText(old), '旧设定')
  // The first library write keeps the migrated entries.
  const saved = change(old, { action: 'select', id: '' })
  assert.deepEqual(view(saved).items.map(item => item.name), ['我的性格', '方案二的性格'])
  assert.equal(view({ promptOverrides: { story: '正文' } }).items.length, 0)
})
