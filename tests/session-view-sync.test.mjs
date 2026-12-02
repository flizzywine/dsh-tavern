import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createSessionViewSync } from '../tavern-plugin/lib/domain/session-view-sync.js'
import { freezeJson } from '../tavern-plugin/lib/domain/freeze-json.js'
const context = vm.createContext({})
vm.runInContext(fs.readFileSync(new URL('../tavern-plugin/lib/domain/indexed-array.js', import.meta.url), 'utf8').replace(/^export .*$/gm,'') + '\n' + fs.readFileSync(new URL('../tavern-plugin/src/client/modules/session-view-sync.js', import.meta.url), 'utf8') + '\nthis.reader = createSessionViewReader', context)
const json = value => JSON.parse(JSON.stringify(value))
const sample = () => ({ activity: { busy: false }, replyProjections: [{ turn: 1, text: 'old' }], inputSources: { a: 'input' }, inputTemplateDisplays: {}, tavernHelper: { messages: [{ mes: 'old', variables: { hp: 1 } }], variables: { hp: 1 } } })

test('wire delta reconstructs append, edits, rollback, deletions and helper lifecycle', () => {
  const server = createSessionViewSync(), begin = context.reader()
  let view = sample()
  const apply = () => {
    const request = begin('one')
    const result = server('one', view, request.cursor)
    assert.deepEqual(json(request.accept(json(result)).view), json(view))
    return result
  }
  assert.ok(apply().view)
  assert.equal(apply().viewDelta.set.length, 0)
  view.replyProjections.push({ turn: 2, text: 'new' })
  view.tavernHelper.messages.push({ mes: 'new' })
  view.inputSources.b = 'second'
  view.activity.busy = true
  apply()
  view.replyProjections[0].text = 'edit'
  view.tavernHelper.messages[0].variables.hp = 2
  view.tavernHelper.variables.hp = 2
  delete view.inputSources.a
  apply()
  view.replyProjections.length = 0
  view.tavernHelper = null
  apply()
  view.replyProjections = null
  apply()
  view.replyProjections = []
  view.tavernHelper = sample().tavernHelper
  apply()
  delete view.tavernHelper
  apply()
  view = null
  apply()
  view = sample()
  assert.ok(apply().view)
})

for (const full of [false, true]) test(`superseded ${full ? 'full' : 'delta'} response returns newest null snapshot with coherent metadata`, () => {
  const begin = context.reader()
  begin('A').accept({ ok: true, viewCursor: 'base', view: { value: 1 } })
  const old = begin('A'), next = begin('A')
  next.accept({ ok: true, runtimeGeneration: 'new', viewCursor: 'null', view: null })
  const value = old.accept(full ? { ok: true, runtimeGeneration: 'old', viewCursor: 'old', view: { value: 0 } } :
    { ok: true, runtimeGeneration: 'old', viewCursor: 'old', viewDelta: { baseCursor: 'base', set: [[['value'], 0]], remove: [] } })
  assert.deepEqual(json(value), { ok: true, runtimeGeneration: 'new', viewCursor: 'null', view: null })
})

test('structural Merkle hash treats frozen shared subtrees and mutable equivalents identically and detects nested changes', () => {
  const server = createSessionViewSync()
  const shared = freezeJson({ region: { lore: 'L'.repeat(500), hp: 100 }, tags: ['a', 'b'] })
  const frozenView = {
    tavernHelper: { messages: [freezeJson({ message_id: 0, swipes_data: [shared], variables: shared })] },
    replyProjections: [],
    mvuReceipts: []
  }
  const first = server('s', frozenView)
  assert.ok(first.view)
  // Value-identical mutable view with undefined members / -0 must produce an empty delta.
  const mutableCopy = {
    tavernHelper: { messages: [{ message_id: 0, ignored: undefined, swipes_data: [{ region: { lore: 'L'.repeat(500), hp: 100 }, tags: ['a', 'b'] }], variables: { region: { lore: 'L'.repeat(500), hp: 100 }, tags: ['a', 'b'] } }] },
    replyProjections: [],
    mvuReceipts: []
  }
  const same = server('s', mutableCopy, first.viewCursor)
  assert.equal(same.viewDelta.set.length, 0)
  assert.equal(same.viewDelta.remove.length, 0)
  // Deeply nested change must still be detected immediately.
  mutableCopy.tavernHelper.messages[0].variables.region.hp = 99
  const changed = server('s', mutableCopy, same.viewCursor)
  assert.equal(changed.viewDelta.set.length, 1)
  assert.deepEqual(changed.viewDelta.set[0][0], ['tavernHelper', 'messages', 0])
})
