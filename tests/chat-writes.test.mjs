import test from 'node:test'
import assert from 'node:assert/strict'
import { createChatWrites } from '../tavern-plugin/lib/domain/chat-writes.js'
import { serverTemplateSyncState } from '../tavern-plugin/lib/domain/server-template-sync.js'

function fixture(persist = async () => saved) {
  const events = []
  const writes = createChatWrites({
    persistence: Object.fromEntries(['write', 'writeHeader', 'update', 'patch'].map(name => [name, persist])),
    isDeleted: id => id === 'deleted',
    candidatesChanged: (chat, metadata) => events.push(['candidates', chat, metadata]),
    syncSummary: async (chat, observation) => events.push(['summary', chat, observation]),
    publish: sessionId => events.push(['publish', sessionId]),
    syncTemplates: (chat, metadata) => events.push(['templates', chat, metadata]),
    queueCompaction: sessionId => events.push(['compaction', sessionId])
  })
  return { writes, events }
}
const saved = { id: 'chat', sessionId: 'session', _storageRevision: 2 }
const input = { ...saved, messages: [{ role: 'assistant', text: '正文' }] }
function commit(writes, kind, source) {
  const metadata = { source }
  if (kind === 'write') return writes.write(input, metadata)
  if (kind === 'header') return writes.writeHeader(input, {}, metadata)
  if (kind === 'update') return writes.update('chat', value => value, metadata)
  return writes.patch('chat', 1, [], metadata)
}

test('各类写入保留通知顺序与 mailbox、压缩、Skill 的原有豁免', async () => {
  const policies = {
    ordinary: { write: 'candidates summary publish templates compaction', header: 'candidates summary publish templates compaction', update: 'candidates summary publish templates compaction', patch: 'candidates summary publish templates compaction' },
    'candidate.mailbox.accept': { write: 'candidates publish templates compaction', header: 'candidates summary publish templates compaction', update: 'candidates summary publish templates compaction', patch: 'candidates publish templates compaction' },
    'compaction.commit': { write: 'candidates summary publish templates', header: 'candidates summary publish templates compaction', update: 'candidates summary publish templates', patch: 'candidates summary publish templates compaction' },
    'writing-skill.switch': { write: 'candidates summary publish templates compaction', header: 'candidates summary publish templates compaction', update: 'candidates summary publish', patch: 'candidates summary publish templates compaction' }
  }
  for (const [source, kinds] of Object.entries(policies)) {
    for (const [kind, expected] of Object.entries(kinds)) {
      const { writes, events } = fixture()
      assert.equal(await commit(writes, kind, source), saved)
      assert.equal(events.map(([name]) => name).join(' '), expected, `${kind}: ${source}`)
      const summary = events.find(([name]) => name === 'summary')
      if (summary) assert.equal(summary[1], kind === 'header' ? input : saved)
    }
  }
})

test('正文和楼层变化要求刷新预览，仅更新结算字段时继续使用已有预览', async () => {
  const { writes, events } = fixture()
  for (const [change, refreshPreview] of [
    [{ op: 'splice', path: ['messages'], index: 2, deleteCount: 0, items: [input.messages[0]] }, true],
    [{ op: 'set', path: ['messages', 2, 'text'], value: '更新后的正文' }, true],
    [{ op: 'set', path: ['messages', 2, 'variables', 0], value: { status: 'ok' } }, false],
  ]) {
    await writes.patch('chat', 1, [change], { source: 'ordinary' })
    assert.deepEqual(events.findLast(([name]) => name === 'summary')[2], { metadataOnly: true, refreshPreview })
  }
})

test('带 returnProjection 的 patch 读取副作用头时保留 mvu.owner，开场 MVU 初始化期间继续阻塞模板同步', async () => {
  const full = {
    id: 'chat', sessionId: 'session', _storageRevision: 2, mode: 'story', settleStatus: 'done',
    mvu: { enabled: true, owner: 'official', openingInitialization: { version: 2, status: 'pending' } }
  }
  const templates = []
  const writes = createChatWrites({
    persistence: {
      write: async () => full,
      writeHeader: async () => full,
      update: async () => full,
      patch: async () => ({ id: 'chat', _storageRevision: 2 }),
      readSlice: async (_id, _indices, fields) => {
        const projected = {}
        for (const field of fields) {
          const parts = field.split('.')
          let value = full
          for (const part of parts) value = value?.[part]
          if (value === undefined) continue
          let target = projected
          for (const part of parts.slice(0, -1)) target = target[part] ??= {}
          target[parts.at(-1)] = structuredClone(value)
        }
        return { chat: projected }
      }
    },
    isDeleted: () => false,
    candidatesChanged: () => {},
    syncSummary: async () => {},
    publish: () => {},
    syncTemplates: chat => templates.push(chat),
    queueCompaction: () => {}
  })
  await writes.patch('chat', 1, [{ op: 'set', path: ['updatedAt'], value: 1 }], {
    source: 'player.input',
    returnProjection: ['id', '_storageRevision']
  })
  assert.equal(templates.length, 1)
  assert.equal(templates[0].mvu?.owner, 'official')
  assert.equal(serverTemplateSyncState(templates[0]).blocked, true)
})

test('patchQuiet 与 patchHead 默认附带最小 returnProjection 且允许调用方覆盖', async () => {
  const calls = []
  const writes = createChatWrites({
    persistence: {
      write: async c => c,
      writeHeader: async c => c,
      update: async () => null,
      patch: async (_id, _rev, _changes, metadata) => { calls.push(metadata); return { id: 'chat', _storageRevision: 2 } },
      readSlice: async () => ({ chat: { id: 'chat', sessionId: 's', _storageRevision: 2 } })
    },
    isDeleted: () => false,
    candidatesChanged: () => {},
    syncSummary: async () => {},
    publish: () => {},
    syncTemplates: () => {},
    queueCompaction: () => {}
  })
  await writes.patchQuiet('chat', 1, [{ op: 'set', path: ['updatedAt'], value: 1 }], { source: 'test.quiet' })
  await writes.patchHead('chat', 1, [{ op: 'set', path: ['updatedAt'], value: 2 }], { source: 'test.head' })
  assert.deepEqual(calls[0].returnProjection, ['id', '_storageRevision'])
  assert.deepEqual(calls[1].returnProjection, ['id', '_storageRevision', 'updatedAt'])
})
