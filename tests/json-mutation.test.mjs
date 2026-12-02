import assert from 'node:assert/strict'
import test from 'node:test'

import { diffJson } from '../tavern-plugin/lib/domain/json-mutation.js'

test('general diff retains arbitrary-input JSON normalization',()=>{
  assert.deepEqual(diffJson({value:undefined,date:new Date('2020-01-01T00:00:00Z')},{value:null,date:new Date('2020-01-01T00:00:00Z')}),[
    {op:'set',path:['value'],value:null}
  ])
})

test('diffJson short-circuits shared subtrees and preserves JSON edge semantics', () => {
  const shared = { nested: [{ a: 1 }, { b: 'unchanged' }] }
  assert.deepEqual(diffJson({ keep: shared, count: 1 }, { keep: shared, count: 2 }), [
    { op: 'set', path: ['count'], value: 2 }
  ])
  // -0 and +0 normalize to 0 both when comparing and when emitted as a new value.
  assert.deepEqual(diffJson({ zero: -0 }, { zero: 0 }), [])
  const negZeroChanges = diffJson({ zero: 1 }, { zero: -0 })
  assert.deepEqual(negZeroChanges, [{ op: 'set', path: ['zero'], value: 0 }])
  assert.equal(Object.is(negZeroChanges[0].value, 0), true)
  // Array slots containing undefined/function/symbol normalize to null.
  assert.deepEqual(diffJson([undefined, () => {}, Symbol('x')], [null, null, null]), [])
  assert.deepEqual(diffJson([1, undefined], [1, 2]), [{ op: 'set', path: [1], value: 2 }])
  // Arrays with a custom toJSON still fall back to JSON normalization.
  const customArrA = Object.assign([1], { toJSON() { return { tag: 'a' } } })
  const customArrB = Object.assign([1], { toJSON() { return { tag: 'b' } } })
  assert.deepEqual(diffJson({ list: customArrA }, { list: customArrB }), [
    { op: 'set', path: ['list', 'tag'], value: 'b' }
  ])
  // Object properties with undefined/function/symbol are omitted by JSON.stringify.
  assert.deepEqual(diffJson({ a: 1, skip: undefined, fn: () => {} }, { a: 1 }), [])
  // Custom toJSON objects still normalize and diff cleanly.
  const customA = { toJSON() { return { tag: 'v1' } } }
  const customB = { toJSON() { return { tag: 'v2' } } }
  assert.deepEqual(diffJson({ box: customA }, { box: customB }), [
    { op: 'set', path: ['box', 'tag'], value: 'v2' }
  ])
  // Non-finite numbers still normalize to null.
  assert.deepEqual(diffJson({ n: NaN }, { n: null }), [])
  assert.deepEqual(diffJson({ n: Infinity }, { n: 1 }), [{ op: 'set', path: ['n'], value: 1 }])
})
