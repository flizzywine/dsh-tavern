import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  exportCharacterBook,
  exportSillyTavernWorldBook,
  inspectWorldBookDocument,
  updateWorldBookDocument
} from '../tavern-plugin/lib/domain/worldbook-resource.js'
import { mergeWorldBooks } from '../tavern-plugin/lib/domain/worldbook-merge.js'
import { buildWorldBookPromptLayout } from '../tavern-plugin/lib/domain/worldbook-prompt-layout.js'
import { createWorldbookFiles } from '../tavern-plugin/lib/domain/worldbook-files.js'
import {
  patchTavernHelperWorldbookEntries,
  projectTavernHelperWorldbook,
  replaceTavernHelperWorldbookOperations
} from '../tavern-plugin/lib/domain/tavern-helper-worldbook.js'

function assertKeysMatchUids(exported) {
  const entries = Object.entries(exported.entries)
  const seen = new Set()
  for (const [key, entry] of entries) {
    assert.equal(typeof entry.uid, 'number', `entry ${entry.comment} uid should be a number`)
    assert.ok(Number.isSafeInteger(entry.uid) && entry.uid >= 0, `entry ${entry.comment} uid should be a non-negative safe integer`)
    assert.equal(key, String(entry.uid), `entry key ${key} must strictly match String(uid) ${entry.uid}`)
    assert.ok(!seen.has(entry.uid), `duplicate uid ${entry.uid}`)
    seen.add(entry.uid)
  }
}

test('Issue #1925: missing id colliding with later explicit id does not overwrite entry', () => {
  const card = {
    character_book: {
      name: 'Issue 1925 测试书',
      entries: [
        { id: 0, comment: '甲', keys: ['甲'], content: '甲正文', enabled: true, custom_a: 'keep-a' },
        { comment: '乙', keys: ['乙'], content: '乙正文', enabled: true, custom_b: 'keep-b' },
        { id: 1, comment: '丙', keys: ['丙'], content: '丙正文', enabled: true, custom_c: 'keep-c' }
      ]
    }
  }

  const exported = exportSillyTavernWorldBook(card)
  assertKeysMatchUids(exported)

  const byComment = new Map(Object.values(exported.entries).map(entry => [entry.comment, entry]))
  assert.equal(byComment.size, 3)
  assert.equal(byComment.get('甲').uid, 0)
  assert.equal(byComment.get('丙').uid, 1)
  assert.equal(byComment.get('乙').uid, 2)
  assert.equal(byComment.get('乙').content, '乙正文')

  const view = inspectWorldBookDocument(card)
  assert.equal(view.entryCount, 3)
  assert.deepEqual(
    view.entries.map(entry => ({ comment: entry.comment, sourceUid: entry.sourceUid })),
    [
      { comment: '甲', sourceUid: 0 },
      { comment: '乙', sourceUid: 2 },
      { comment: '丙', sourceUid: 1 }
    ]
  )

  // Roundtrip back to character_book preserves all 3 entries and their original custom fields.
  const roundtrip = exportCharacterBook(exported)
  assert.equal(roundtrip.entries.length, 3)
  const roundtripByComment = new Map(roundtrip.entries.map(entry => [entry.comment, entry]))
  assert.equal(roundtripByComment.get('甲').custom_a, 'keep-a')
  assert.equal(roundtripByComment.get('乙').custom_b, 'keep-b')
  assert.equal(roundtripByComment.get('丙').custom_c, 'keep-c')
})

test('adding embedded entries reserves the UIDs already visible to scripts', () => {
  for (const fields of [{}, { id: 0 }, { id: 'legacy-id' }]) {
    const book = { entries: [{ id: 0, comment: 'A' }, { ...fields, comment: 'B' }, { id: 1, comment: 'C' }] }
    const before = inspectWorldBookDocument(book).entries.map(entry => entry.sourceUid)
    assert.deepEqual(before, [0, 2, 1])
    const add = { op: 'add', entry: { comment: 'D' } }
    assert.throws(() => updateWorldBookDocument(book, { operations: [{ ...add, uid: 2 }] }), /编号无效或重复/)
    const updated = updateWorldBookDocument(book, { operations: [add, { op: 'add', entry: { comment: 'E' } }] })
    assert.deepEqual(updated.view.entries.map(entry => entry.sourceUid), [...before, 3, 4])
    assert.equal(exportSillyTavernWorldBook(updated.document).entries[2].comment, 'B')
    assert.deepEqual(updated.document.entries.slice(0, 3), book.entries)
  }
})

function patchBook(book, patch) {
  const view = inspectWorldBookDocument(book)
  const requested = patchTavernHelperWorldbookEntries(projectTavernHelperWorldbook(view).entries, patch)
  return updateWorldBookDocument(book, { operations: replaceTavernHelperWorldbookOperations(view, requested) })
}

test('delete and add in one batch keep the original script UID attached to the surviving entry', () => {
  const book = { entries: [{ comment: 'A' }, { comment: 'B' }] }
  const updated = updateWorldBookDocument(book, { operations: [
    { op: 'add', entry: { comment: 'D' } }, { op: 'delete', ref: 'entry:0' }
  ] })
  const reloaded = JSON.parse(JSON.stringify(updated.document))
  const written = patchBook(reloaded, { upserts: [{ uid: 1, content: '写给 B' }] })
  assert.deepEqual(written.view.entries.map(e => [e.comment, e.content]), [['B', '写给 B'], ['D', '']])
  assert.deepEqual(book.entries, [{ comment: 'A' }, { comment: 'B' }])
})

test('a script can add a free UID while deleting an earlier row without taking over any fallback UID', () => {
  const book = { entries: [{ id: 10, comment: 'A' }, { comment: 'B' }, { id: 10, comment: 'C' },
    { id: 'legacy-id', comment: 'E', extensions: { other: true } }] }
  const result = patchBook(book, { deletes: [10], upserts: [{ uid: 0, name: 'D', content: '新增' }] })
  assert.deepEqual(result.view.entries.map(e => [e.comment, e.sourceUid]), [['B', 1], ['C', 2], ['E', 3], ['D', 0]])
  assert.equal(result.document.entries[2].id, 'legacy-id')
  assert.equal(result.document.entries[2].extensions.other, true)
  assert.equal(exportSillyTavernWorldBook(result.document).entries[3].comment, 'E')
  assert.throws(() => updateWorldBookDocument(book, { operations: [
    { op: 'delete', ref: 'entry:0' }, { op: 'add', uid: 2 }
  ] }), /编号无效或重复/)
})

test('a saved fallback for a string ID yields to a numeric ID added by an external editor', () => {
  const book = { entries: [{ id: 10 }, { id: 'legacy-id', comment: 'B' }] }
  const { document } = updateWorldBookDocument(book, { operations: [{ op: 'delete', ref: 'entry:0' }] })
  assert.equal(inspectWorldBookDocument(document).entries[0].sourceUid, 1)
  document.entries.push({ id: 1, comment: 'C' })
  assert.deepEqual(inspectWorldBookDocument(document).entries.map(entry => entry.sourceUid), [0, 1])
  assert.equal(exportSillyTavernWorldBook(document).entries[1].comment, 'C')
})

test('entry changes require a real ref and reject duplicate or conflicting deletions before editing', () => {
  const embedded = { entries: [{}, {}, {}] }
  const standalone = { entries: { 0: {}, 1: {}, 2: {} } }
  for (const book of [embedded, standalone]) {
    const apply = (...operations) => updateWorldBookDocument(book, { operations })
    for (const op of ['update', 'delete']) {
      for (const ref of [undefined, null, '', ' ', 'entry:', 'entry: ', [], ['entry:0']]) {
        assert.throws(() => apply({ op, ref }), /条目/)
      }
      const del = { op: 'delete', ref: 'entry:1' }
      const other = { op, ref: 'entry:1' }
      assert.throws(() => apply(del, other), /重复|冲突/)
      assert.throws(() => apply(other, del), /重复|冲突/)
    }
    const result = apply({ op: 'delete', ref: 'entry:0' }, { op: 'delete', ref: 'entry:2' })
    assert.deepEqual(result.view.entries.map(entry => Number(entry.sourceUid)), [1])
  }
  for (const ref of ['entry:0x0', 'entry:00', 'entry:0.0', 'entry:+0', 'entry:0e2']) {
    assert.throws(() => updateWorldBookDocument(embedded, { operations: { op: 'delete', ref } }), /条目/)
  }
})

test('script allocation reserves standalone storage keys independently of entry UIDs', () => {
  assert.deepEqual(exportCharacterBook({ entries: { 7: {}, 12: {} } }).entries.map(entry => entry.id), [7, 12])
  const book = { entries: { 1: { uid: 0, comment: '原文' } } }
  const result = patchBook(book, { upserts: [{ name: '新增' }] })
  assert.deepEqual(result.document.entries[1], book.entries[1])
  assert.equal(result.document.entries[2].comment, '新增')
  const wrapped = patchBook({ entries: { 0: { uid: Number.MAX_SAFE_INTEGER } } }, { upserts: [{ name: '回绕' }] })
  assert.equal(wrapped.document.entries[1].comment, '回绕')
})

test('embedded additions find free UIDs when the largest safe ID is already taken', () => {
  const book = { entries: [{ id: Number.MAX_SAFE_INTEGER }, {}, { id: 2 }] }
  const added = updateWorldBookDocument(book, { operations: [{ op: 'add' }, { op: 'add' }] })
  assert.deepEqual(added.view.entries.map(entry => entry.sourceUid), [Number.MAX_SAFE_INTEGER, 1, 2, 0, 3])
})

test('clearing keyword overrides cannot revive stale card extensions or conversion provenance', () => {
  const embedded = { case_sensitive: true, match_whole_words: true, entries: [
    { id: 3, constant: false, extensions: { case_sensitive: false, match_whole_words: false, other: 42 } }
  ] }
  const edited = updateWorldBookDocument(embedded, { operations: {
    op: 'update', ref: 'entry:0', patch: { caseSensitive: null, matchWholeWords: null }
  } })
  assert.equal(edited.view.entries[0].caseSensitive, null)
  const standalone = exportSillyTavernWorldBook(embedded)
  delete standalone.entries[3].constant
  delete standalone.entries[3].caseSensitive
  delete standalone.entries[3].matchWholeWords
  delete standalone.case_sensitive
  delete standalone.match_whole_words
  const book = exportCharacterBook(standalone)
  const [entry] = inspectWorldBookDocument(book).entries
  assert.equal(entry.caseSensitive, null)
  assert.equal(entry.matchWholeWords, null)
  assert.equal(entry.rawEntry.extensions.other, 42)
  assert.equal(Object.hasOwn(entry.rawEntry, 'constant'), false)
  assert.equal(book.case_sensitive, undefined)
  assert.equal(book.match_whole_words, undefined)
})

test('Tavern Helper and standalone additions wrap past MAX_SAFE_INTEGER to free UIDs without collision', () => {
  const embedded = { entries: [{ id: Number.MAX_SAFE_INTEGER }, {}, { id: 2 }] }
  const helperEmbedded = patchBook(embedded, { upserts: [{ name: '新增甲' }, { name: '新增乙' }] })
  assert.deepEqual(helperEmbedded.view.entries.map(entry => entry.sourceUid), [Number.MAX_SAFE_INTEGER, 1, 2, 0, 3])

  const sparse = { entries: [{ id: Number.MAX_SAFE_INTEGER }, { id: 2 }] }
  const helperWithExplicitZero = patchBook(sparse, { upserts: [{ uid: 0, name: '零' }, { name: '自动' }] })
  assert.deepEqual(helperWithExplicitZero.view.entries.map(entry => entry.sourceUid), [Number.MAX_SAFE_INTEGER, 2, 0, 1])

  const standalone = {
    entries: {
      [String(Number.MAX_SAFE_INTEGER)]: { uid: Number.MAX_SAFE_INTEGER, comment: '极限', key: [], content: '' },
      '1': { uid: 1, comment: '一', key: [], content: '' },
      '2': { uid: 2, comment: '二', key: [], content: '' },
    },
  }
  const directStandalone = updateWorldBookDocument(standalone, { operations: [
    { op: 'add', entry: { comment: '直接甲' } },
    { op: 'add', entry: { comment: '直接乙' } },
  ] })
  assert.deepEqual(directStandalone.view.entries.map(entry => [entry.sourceUid, entry.comment]), [
    [0, '直接甲'],
    [1, '一'],
    [2, '二'],
    [3, '直接乙'],
    [Number.MAX_SAFE_INTEGER, '极限'],
  ])

  const helperStandalone = patchBook(standalone, { upserts: [{ name: '脚本甲' }, { name: '脚本乙' }] })
  assert.deepEqual(helperStandalone.view.entries.map(entry => [entry.sourceUid, entry.comment]), [
    [0, '脚本甲'],
    [1, '一'],
    [2, '二'],
    [3, '脚本乙'],
    [Number.MAX_SAFE_INTEGER, '极限'],
  ])

  const nearMax = { entries: [{ id: Number.MAX_SAFE_INTEGER }] }
  const wrappedDirect = updateWorldBookDocument(nearMax, {
    operations: [{ op: 'add', uid: Number.MAX_SAFE_INTEGER - 1 }, { op: 'add' }],
  })
  assert.deepEqual(wrappedDirect.view.entries.map(entry => entry.sourceUid), [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 0])

  const wrappedHelper = patchBook(nearMax, {
    upserts: [{ uid: Number.MAX_SAFE_INTEGER - 1, name: '次大' }, { name: '回绕' }],
  })
  assert.deepEqual(wrappedHelper.view.entries.map(entry => entry.sourceUid), [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 0])
})

test('explicit duplicate ids keep the first entry id and reassign later duplicates without conflict', () => {
  const doc = {
    character_book: {
      name: '重复 ID 测试书',
      entries: [
        { id: 1, comment: '首条', keys: ['a'], content: '内容1', enabled: true },
        { id: 1, comment: '次条', keys: ['b'], content: '内容2', enabled: true },
        { id: 1, comment: '三条', keys: ['c'], content: '内容3', enabled: true },
        { id: 1005, comment: '大号一', keys: ['d'], content: '内容4', enabled: true },
        { id: 1005, comment: '大号二', keys: ['e'], content: '内容5', enabled: true }
      ]
    }
  }

  const exported = exportSillyTavernWorldBook(doc)
  assertKeysMatchUids(exported)

  const byComment = new Map(Object.values(exported.entries).map(entry => [entry.comment, entry]))
  assert.equal(byComment.size, 5)
  assert.equal(byComment.get('首条').uid, 1)
  assert.equal(byComment.get('大号一').uid, 1005)
  assert.notEqual(byComment.get('次条').uid, 1)
  assert.notEqual(byComment.get('三条').uid, 1)
  assert.notEqual(byComment.get('大号二').uid, 1005)
})

test('missing, null, empty, non-numeric, negative, and float ids are handled without collision', () => {
  const doc = {
    character_book: {
      name: '异常 ID 测试书',
      entries: [
        { id: null, comment: 'nullId', keys: ['k0'], content: 'c0', enabled: true },
        { id: '', comment: 'emptyId', keys: ['k1'], content: 'c1', enabled: true },
        { id: '   ', comment: 'blankId', keys: ['k2'], content: 'c2', enabled: true },
        { id: 'not-a-number', comment: 'nanId', keys: ['k3'], content: 'c3', enabled: true },
        { id: -3, comment: 'negId', keys: ['k4'], content: 'c4', enabled: true },
        { id: 1.5, comment: 'floatId', keys: ['k5'], content: 'c5', enabled: true },
        { id: 0, comment: 'explicitZero', keys: ['k6'], content: 'c6', enabled: true },
        { id: ' 2 ', comment: 'explicitStringTwo', keys: ['k7'], content: 'c7', enabled: true }
      ]
    }
  }

  const exported = exportSillyTavernWorldBook(doc)
  assertKeysMatchUids(exported)

  const byComment = new Map(Object.values(exported.entries).map(entry => [entry.comment, entry]))
  assert.equal(byComment.size, 8)
  assert.equal(byComment.get('explicitZero').uid, 0)
  assert.equal(byComment.get('explicitStringTwo').uid, 2)
})

test('unique explicit sparse large ids remain unchanged', () => {
  const doc = {
    character_book: {
      name: '稀疏大编号测试书',
      entries: [
        { id: 1001, comment: '千一', keys: ['a'], content: 'A', enabled: true },
        { id: 2050, comment: '两千零五十', keys: ['b'], content: 'B', enabled: true },
        { id: 99999, comment: '九万九', keys: ['c'], content: 'C', enabled: true }
      ]
    }
  }

  const exported = exportSillyTavernWorldBook(doc)
  assertKeysMatchUids(exported)

  assert.equal(exported.entries['1001'].comment, '千一')
  assert.equal(exported.entries['2050'].comment, '两千零五十')
  assert.equal(exported.entries['99999'].comment, '九万九')
  assert.equal(Object.keys(exported.entries).length, 3)
})

test('downstream mergeWorldBooks, buildWorldBookPromptLayout, and worldbook-files preserve all entries', async t => {
  const embeddedDoc = {
    character_book: {
      name: '卡内世界书',
      entries: [
        { id: 0, comment: '甲', keys: ['甲'], content: '甲正文', enabled: true, constant: true },
        { comment: '乙', keys: ['乙'], content: '乙正文', enabled: true, constant: true },
        { id: 1, comment: '丙', keys: ['丙'], content: '丙正文', enabled: true, constant: false }
      ]
    }
  }
  const extraDoc = {
    name: '附加独立书',
    entries: {
      '0': { uid: 0, comment: '丁', key: ['丁'], content: '丁正文', disable: false, constant: true, order: 100, position: 0 }
    }
  }

  const primaryRecord = {
    source: { kind: 'card', cardPath: 'cards/test.json' },
    document: embeddedDoc,
    view: inspectWorldBookDocument(embeddedDoc)
  }
  const extraRecord = {
    source: { kind: 'standalone', path: 'worldbooks/extra.json' },
    document: extraDoc,
    view: inspectWorldBookDocument(extraDoc)
  }

  // 1. mergeWorldBooks keeps all 4 entries with unique valid uids.
  const merged = mergeWorldBooks([primaryRecord, extraRecord])
  assertKeysMatchUids(merged.document)
  assert.equal(Object.keys(merged.document.entries).length, 4)

  // 2. buildWorldBookPromptLayout maps merged entries back to their original book & entryRef.
  const layout = buildWorldBookPromptLayout({ records: [primaryRecord, extraRecord] })
  const prefixByTitle = new Map(layout.prefix.map(item => [item.title, item]))
  assert.equal(prefixByTitle.get('甲').entryRef, 'entry:0')
  assert.equal(prefixByTitle.get('甲').bookIndex, 0)
  assert.equal(prefixByTitle.get('乙').entryRef, 'entry:1')
  assert.equal(prefixByTitle.get('乙').bookIndex, 0)
  assert.equal(prefixByTitle.get('丁').entryRef, 'entry:0')
  assert.equal(prefixByTitle.get('丁').bookIndex, 1)

  // 3. worldbook-files (backing query_lorebook list/read/search) sees all 3 exported entries.
  const exported = exportSillyTavernWorldBook(embeddedDoc)
  const exportedView = inspectWorldBookDocument(exported)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'worldbook-uid-files-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const agent = { session: { id: 'game-1925' } }
  const state = {
    chat: { sessionId: 'game-1925', cardPath: 'cards/test.json', worldbookStrategy: 'native-skills' },
    worldBook: { source: primaryRecord.source, document: exported, view: exportedView }
  }
  const files = createWorldbookFiles({ directory, load: async scope => scope === agent ? state : null })
  const lookup = { scope: agent }

  const listed = await files.listFiles({}, lookup)
  assert.deepEqual(listed.files.map(file => file.title).sort(), ['丙', '乙', '甲'])

  const readYi = await files.readByKeyword({ keyword: '乙' }, lookup)
  assert.equal(readYi.status, 'found')
  assert.equal(readYi.title, '乙')
  assert.equal(readYi.text, '乙正文')
})
