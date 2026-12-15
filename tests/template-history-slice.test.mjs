import test from 'node:test'
import assert from 'node:assert/strict'

import { createTemplateHistoryWindow } from '../tavern-plugin/lib/vendor/st-prompt-template/host-build/history-window.js'
import { createNativeTemplateConnection } from '../tavern-plugin/lib/vendor/st-prompt-template/host-build/native-connection.js'

function windowOf(count, from) {
  const reads = []
  const row = id => ({ mes: 'm' + id, variables: id % 100 === 7 ? [{ id }] : [] })
  const history = createTemplateHistoryWindow({ window: { from, messageCount: count },
    rows: Array.from({ length: count - from }, (_, index) => row(from + index)),
    read: id => (reads.push(id), row(id)) })
  return { chat: history.chat, reads }
}

test('slice keeps native bounds and copy semantics', () => {
  const { chat } = windowOf(10, 0)
  for (const args of [[], [3], [-3], [2, 5], [5, 2], [-4, -1], [0, 99], [undefined, 4], [NaN, 2]])
    assert.deepEqual(chat.slice(...args).map(message => message.mes), Array.prototype.slice.apply(chat, args).map(message => message.mes), JSON.stringify(args))
  const copy = chat.slice(0, 3)
  copy[1] = { mes: 'replaced' }
  assert.equal(copy[1].mes, 'replaced')
  assert.equal(chat[1].mes, 'm1')
  assert.equal(Object.keys(chat).includes('slice'), false)
})

function windowedRows(count, from) {
  return Array.from({ length: count - from }, (_, index) => {
    const id = from + index
    return { mes: 'm' + id, swipe_id: 0, variables: [{ stat_data: { hp: id, nested: { a: 1, b: 2 } } }] }
  })
}

test('windowed incremental save preserves concurrent and nested edits while reconciling server patches on other rows', async () => {
  const from = 90, count = 100
  const savedRequests = []
  let releaseSave
  const rpc = async (method, { state }) => {
    if (method === 'getFullPromptTemplateState') {
      return {
        historyWindow: { from, messageCount: count, token: 't1', revision: 1 },
        capabilities: { statePatch: 1 },
        state: { chat: windowedRows(count, from), chat_metadata: { variables: {} }, stateRevision: 1 },
        environment: { extension_settings: { variables: { global: {} }, EjsTemplate: {} } }
      }
    }
    assert.equal(method, 'saveFullPromptTemplateState')
    savedRequests.push(structuredClone(state.changes))
    if (savedRequests.length === 1) {
      await new Promise(resolve => { releaseSave = resolve })
      // Server bumps stateRevision and patches a different row (95) while client only edited row 99.
      return {
        updated: true,
        statePatch: [
          { op: 'set', path: ['stateRevision'], value: 2 },
          { op: 'set', path: ['chat', 95, 'mes'], value: 'server-95' },
          { op: 'set', path: ['chat', 95, 'variables', 0, 'stat_data', 'nested', 'a'], value: 10 },
          { op: 'set', path: ['chat', 95, 'variables', 0, 'stat_data', 'nested', 'b'], value: 20 }
        ]
      }
    }
    return { updated: true, statePatch: [{ op: 'set', path: ['stateRevision'], value: 3 }] }
  }
  rpc.readHistory = () => { throw new Error('unexpected history read') }

  const conn = await createNativeTemplateConnection({ sessionId: 's', rpc })
  conn.snapshot.chat[99].mes = 'edit-99'
  const firstSave = conn.callbacks.saveChatConditional(conn.snapshot)
  // Wait for first save to enter in-flight RPC.
  while (!releaseSave) await Promise.resolve()
  // Concurrent edits during in-flight save: nested edit on row 95 (b) and row 99 (hp) and untouched row 92.
  conn.snapshot.chat[95].variables[0].stat_data.nested.b = 999
  conn.snapshot.chat[99].variables[0].stat_data.hp = 500
  conn.snapshot.chat[92].mes = 'concurrent-92'
  releaseSave()
  await firstSave

  // Server patch applied to untouched fields on row 95; concurrent nested edit on row 95.b preserved.
  assert.equal(conn.snapshot.chat[95].mes, 'server-95')
  assert.equal(conn.snapshot.chat[95].variables[0].stat_data.nested.a, 10)
  assert.equal(conn.snapshot.chat[95].variables[0].stat_data.nested.b, 999)
  assert.equal(conn.snapshot.chat[99].variables[0].stat_data.hp, 500)
  assert.equal(conn.snapshot.chat[92].mes, 'concurrent-92')

  // Next save should send only the 3 concurrent edits, not the already-acknowledged row 99 mes or server-95.
  await conn.callbacks.saveChatConditional(conn.snapshot)
  assert.deepEqual(
    savedRequests[1].map(c => c.path),
    [['chat', 92, 'mes'], ['chat', 95, 'variables', 0, 'stat_data', 'nested', 'b'], ['chat', 99, 'variables', 0, 'stat_data', 'hp']]
  )
})

test('windowed save handles full-state receipt cloning, conflict recovery via refresh/resetLocal, and legacy non-patch protocol', async () => {
  const from = 90, count = 100
  // 1) Legacy full-state receipt (result.state) + legacy !supportsPatches protocol
  const legacySaved = []
  let leakedReceipt
  const legacyRpc = async (method, { state }) => {
    if (method === 'getFullPromptTemplateState') {
      return {
        historyWindow: { from, messageCount: count, token: 't-legacy', revision: 1 },
        capabilities: {},
        state: { chat: windowedRows(count, from), chat_metadata: { variables: {} }, stateRevision: 1 },
        environment: { extension_settings: { variables: { global: {} }, EjsTemplate: {} } }
      }
    }
    assert.equal(method, 'saveFullPromptTemplateState')
    assert.ok(Array.isArray(state.chat), 'legacy protocol sends full chat array')
    // Mutate submitted state in-place to prove internal base was defensively cloned.
    state.chat[90].mes = 'mutated-by-rpc'
    legacySaved.push(state.chat[99].mes)
    leakedReceipt = structuredClone(state)
    leakedReceipt.chat[90].mes = 'm90'
    leakedReceipt.stateRevision = 2
    return { updated: true, state: leakedReceipt }
  }
  legacyRpc.readHistory = () => { throw new Error('unexpected history read') }
  const legacyConn = await createNativeTemplateConnection({ sessionId: 's', rpc: legacyRpc })
  legacyConn.snapshot.chat[99].mes = 'legacy-edit'
  await legacyConn.callbacks.saveChatConditional(legacyConn.snapshot)
  assert.deepEqual(legacySaved, ['legacy-edit'])
  // Mutating returned result.state after save must not corrupt baseline.
  leakedReceipt.chat[99].mes = 'corrupted-after-return'
  assert.deepEqual(await legacyConn.callbacks.saveChatConditional(legacyConn.snapshot), { updated: false })
  assert.equal(legacyConn.snapshot.chat[90].mes, 'm90')

  // 2) Conflict / rollback / branch switch does not pollute baseline and recovers on refresh/resetLocal
  let serverRevision = 1
  let serverRows = windowedRows(count, from)
  let token = 't-branch-a'
  let failSave = true
  const conflictRpc = async (method, args) => {
    if (method === 'getFullPromptTemplateState') {
      return {
        historyWindow: { from, messageCount: count, token, revision: serverRevision },
        capabilities: { statePatch: 1 },
        state: { chat: structuredClone(serverRows), chat_metadata: { variables: {} }, stateRevision: serverRevision },
        environment: { extension_settings: { variables: { global: {} }, EjsTemplate: {} } }
      }
    }
    if (failSave) throw new Error('PROMPT_TEMPLATE_STATE_CONFLICT')
    return { updated: true, statePatch: [{ op: 'set', path: ['stateRevision'], value: ++serverRevision }] }
  }
  conflictRpc.readHistory = () => { throw new Error('unexpected history read') }
  const conn = await createNativeTemplateConnection({ sessionId: 's', rpc: conflictRpc, services: { onPersistenceError: () => {} } })
  conn.snapshot.chat[99].mes = 'local-conflict'
  await assert.rejects(conn.callbacks.saveChatConditional(conn.snapshot), /CONFLICT/)
  // resetLocal restores pre-conflict baseline.
  conn.resetLocal()
  assert.equal(conn.snapshot.chat[99].mes, 'm99')
  // Branch switch on server + refresh replaces history cleanly.
  serverRevision = 5
  token = 't-branch-b'
  serverRows = windowedRows(count, from)
  serverRows[9].mes = 'branch-b-99'
  await conn.refresh()
  assert.equal(conn.snapshot.chat[99].mes, 'branch-b-99')
  failSave = false
  conn.snapshot.chat[99].mes = 'branch-b-edit'
  const ok = await conn.callbacks.saveChatConditional(conn.snapshot)
  assert.equal(ok.updated, true)
})
