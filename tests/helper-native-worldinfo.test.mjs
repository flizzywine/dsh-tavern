import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { pauseWorldbookWrite } from './fixtures/worldbook-write-control.mjs'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'
import { createTemplateHandlers } from '../tavern-plugin/lib/rpc/template.js'
import { helperHostHarness } from './fixtures/helper-host-harness.mjs'
import { createHelperWorldbookHost } from './fixtures/helper-worldbook-host.mjs'

function connectRun(host) {
  let run
  run = helperHostHarness({ mvuEnabled: false }, { onCall(message) {
    if (message.type !== 'dsh-tavern-helper-call') return
    host.invoke(message.method, message.args).then(result => run.reply(message, result), error => run.reply(message, error.message, false))
  } })
  return run
}

function connect(host) {
  return connectRun(host).window.SillyTavern.getContext()
}

for (const embedded of [false, true]) test(`原生世界书保存/恢复及字段删除：${embedded ? '卡内嵌' : '独立文件'}`, async t => {
  const host = await createHelperWorldbookHost(embedded)
  t.after(host.cleanup)
  const api = connect(host)
  const book = await api.loadWorldInfo('审计书')
  assert.equal(Array.isArray(book.entries), false)
  assert.deepEqual(Array.from(book.entries[7].key), ['旧词'])
  assert.equal(typeof book.entries[7].position === 'object', false)
  book.entries[7].content = '原生改写'
  book.entries[7].key = ['触发词']
  book.entries[7].position = 4
  book.entries[7].depth = 0
  book.entries[7].caseSensitive = true
  book.entries[7].customPluginField = { alive: true }
  delete book.entries[7].unknownEntry
  delete book.entries[7].extensions.vendor
  book.extraRoot = '新增书字段'
  delete book.unknownBook
  await api.saveWorldInfo('审计书', book, true)
  const added = await api.TavernHelper.createLorebookEntries('审计书', [{
    comment: '新增条目',
    content: '新增条目',
    type: 'selective',
    keys: [],
    position: 'after_character_definition',
    depth: 0,
    order: 100,
    probability: 100,
  }])
  assert.equal(added.new_uids.length, 1)
  const addedUid = added.new_uids[0]
  const restoredApi = connect(host)
  const restored = await restoredApi.loadWorldInfo('审计书')
  assert.equal(restored.entries[7].position, 4)
  assert.equal(restored.entries[7].depth, 0)
  assert.equal(restored.entries[7].caseSensitive, true)
  assert.equal(restored.entries[7].customPluginField.alive, true)
  assert.equal(restored.entries[7].unknownEntry, undefined)
  assert.equal(restored.entries[7].extensions.vendor, undefined)
  assert.equal(restored.extraRoot, '新增书字段')
  assert.equal(restored.unknownBook, undefined)
  assert.equal(restored.entries[addedUid].content, '新增条目')
  await restoredApi.TavernHelper.deleteLorebookEntries('审计书', [addedUid])
  delete restored.entries[7].depth
  delete restored.entries[7].caseSensitive
  await restoredApi.saveWorldInfo('审计书', restored)
  const final = await connect(host).loadWorldInfo('审计书')
  assert.equal(final.entries[addedUid], undefined)
  assert.equal(final.entries[7].depth, undefined)
  assert.notEqual(final.entries[7].caseSensitive, true)
  const stored = await host.read()
  assert.equal(Array.isArray(stored.entries), embedded, '存储保持原有格式')
  const entry = embedded ? stored.entries[0] : stored.entries[7]
  assert.equal(entry.content, '原生改写')
  assert.deepEqual(embedded ? entry.keys : entry.key, ['触发词'])
})

test('原生和 Helper 写入共享冲突检测，过期对象和非绑定世界书不能覆盖', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const api = connect(host)
  const stale = await api.loadWorldInfo('审计书')
  await api.TavernHelper.setLorebookEntries('审计书', [{ uid: 7, content: '更新胜出' }])
  await api.loadWorldInfo('审计书') // Later reads must not make the old object look current.
  stale.entries[7].content = '过期内容'
  await assert.rejects(api.saveWorldInfo('审计书', stale), /其他操作修改/)
  assert.equal((await host.read()).entries[7].content, '更新胜出')
  await assert.rejects(api.loadWorldInfo('另一书'), /只能访问/)
  const bad = await api.loadWorldInfo('审计书')
  bad.entries = []
  await assert.rejects(api.saveWorldInfo('审计书', bad), /entries 对象/)
  const duplicate = await api.loadWorldInfo('审计书')
  duplicate.entries[8] = { uid: 7 }
  await assert.rejects(api.saveWorldInfo('审计书', duplicate), /编号无效或重复/)
  const added = await api.loadWorldInfo('审计书')
  added.entries[11] = { uid: 11, content: '新增条目', key: [], position: 1, disable: false }
  await api.saveWorldInfo('审计书', added)
  assert.equal((await host.read()).entries[11].content, '新增条目')
  const deleted = await api.loadWorldInfo('审计书')
  delete deleted.entries[11]
  await api.saveWorldInfo('审计书', deleted)
  assert.equal((await host.read()).entries[11], undefined)
  await assert.rejects(connect(host).saveWorldInfo('审计书', {}), /先读取/)
  assert.equal((await host.read()).entries[7].content, '更新胜出')
})

test('SillyTavern 世界书读写兼容 Helper 兼容库中的聊天世界书', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const run = connectRun(host)
  const win = run.window
  await win.createWorldbook('聊天世界书', [
    { uid: 0, name: '分析', content: '旧分析', enabled: true, strategy: { keys: ['璃绪分析'] } },
  ])
  const api = win.SillyTavern.getContext()

  const loaded = await api.loadWorldInfo('聊天世界书')
  assert.equal(Array.isArray(loaded.entries), false)
  assert.equal(loaded.entries[0].content, '旧分析')

  loaded.entries[0].content = '新分析'
  await api.saveWorldInfo('聊天世界书', loaded)
  const reloaded = await api.loadWorldInfo('聊天世界书')
  assert.equal(reloaded.entries[0].content, '新分析')
  assert.equal((await win.getWorldbook('聊天世界书'))[0].content, '新分析')
})

function connectWith(host, context = {}, intercept = null) {
  let run
  run = helperHostHarness({ mvuEnabled: false, ...context }, { onCall(message) {
    if (message.type !== 'dsh-tavern-helper-call') return
    if (intercept && intercept(message, run)) return
    host.invoke(message.method, message.args).then(result => run.reply(message, result), error => run.reply(message, error.message, false))
  } })
  return run
}

async function addNamedEntry(api, comment, content) {
  const created = await api.TavernHelper.createLorebookEntries('审计书', [{
    comment,
    content,
    type: 'selective',
    keys: [comment],
    position: 'after_character_definition',
    depth: 4,
    order: 100,
    probability: 100,
  }])
  assert.equal(created.new_uids.length, 1)
  return created.new_uids[0]
}

test('host snapshots merge concurrent worldbook edits to different UIDs', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const setup = connectWith(host).window.SillyTavern.getContext()
  const secondUid = await addNamedEntry(setup, '第二', '第二条旧正文')
  const apiA = connectWith(host).window.SillyTavern.getContext()
  const apiB = connectWith(host).window.SillyTavern.getContext()
  const [a, b] = await Promise.all([apiA.loadWorldInfo('审计书'), apiB.loadWorldInfo('审计书')])
  a.entries[7].content = 'A 改写第七条'
  b.entries[secondUid].content = 'B 改写第二条'
  await Promise.all([apiA.saveWorldInfo('审计书', a), apiB.saveWorldInfo('审计书', b)])
  const final = await connect(host).loadWorldInfo('审计书')
  assert.equal(final.entries[7].content, 'A 改写第七条')
  assert.equal(final.entries[secondUid].content, 'B 改写第二条')
  const stored = await host.read()
  assert.equal(stored.entries[7].content, 'A 改写第七条')
  assert.equal(stored.entries[secondUid].content, 'B 改写第二条')
  assert.equal(stored.unknownBook, 'keep')
  assert.equal(stored.entries[7].unknownEntry, 'keep')
})

test('host worldbook merge rejects same-UID conflicts atomically and accepts identical edits', async t => {
  await t.test('different content conflicts without partial writes', async t => {
    const host = await createHelperWorldbookHost()
    t.after(host.cleanup)
    const apiA = connectWith(host).window.SillyTavern.getContext()
    const apiB = connectWith(host).window.SillyTavern.getContext()
    const [a, b] = await Promise.all([apiA.loadWorldInfo('审计书'), apiB.loadWorldInfo('审计书')])
    a.entries[7].content = 'A 冲突版本'
    b.entries[7].content = 'B 冲突版本'
    const results = await Promise.allSettled([apiA.saveWorldInfo('审计书', a), apiB.saveWorldInfo('审计书', b)])
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1)
    const rejected = results.find(result => result.status === 'rejected')
    assert.match(rejected.reason.message, /其他操作修改/)
    assert.match((await host.read()).entries[7].content, /^(A|B) 冲突版本$/)
  })

  await t.test('same content is idempotent and writes once', async t => {
    const host = await createHelperWorldbookHost()
    t.after(host.cleanup)
    const apiA = connectWith(host).window.SillyTavern.getContext()
    const apiB = connectWith(host).window.SillyTavern.getContext()
    const [a, b] = await Promise.all([apiA.loadWorldInfo('审计书'), apiB.loadWorldInfo('审计书')])
    a.entries[7].content = '相同结果'
    b.entries[7].content = '相同结果'
    const before = host.resourceWrites.length
    await Promise.all([apiA.saveWorldInfo('审计书', a), apiB.saveWorldInfo('审计书', b)])
    assert.equal((await host.read()).entries[7].content, '相同结果')
    assert.equal(host.resourceWrites.length - before, 1)
  })
})

test('host merge keeps other-writer additions, deletions and unknown fields', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const setup = connectWith(host).window.SillyTavern.getContext()
  const addedUid = await addNamedEntry(setup, '别处新增', '别处旧正文')
  const doomedUid = await addNamedEntry(setup, '别处删除', '别处旧正文')
  const api = connectWith(host).window.SillyTavern.getContext()
  const snapshot = await api.loadWorldInfo('审计书')
  const lateUid = await addNamedEntry(setup, '读取后新增', '读取后新增正文')
  await setup.TavernHelper.deleteLorebookEntries('审计书', [doomedUid])
  const helper = setup.TavernHelper
  await helper.updateWorldbookWith('审计书', entries => {
    const row = entries.find(entry => entry.uid === addedUid)
    row.content = '别处更新完整'
    return entries
  })
  const raw = await host.read()
  raw.unknownBook = '别处改过的书级未知字段'
  raw.hostOnly = { retained: true }
  raw.entries[7].unknownEntry = '别处改过的条目字段'
  await host.library.replaceNative({ kind: 'standalone', path: 'book.json' }, raw)
  snapshot.entries[7].content = '本调用修改第七条'
  await api.saveWorldInfo('审计书', snapshot)
  const final = await host.read()
  assert.equal(final.entries[7].content, '本调用修改第七条')
  assert.equal(final.entries[7].unknownEntry, '别处改过的条目字段')
  assert.equal(final.entries[addedUid].content, '别处更新完整')
  assert.equal(final.entries[lateUid].content, '读取后新增正文')
  assert.equal(final.entries[doomedUid], undefined)
  assert.equal(final.unknownBook, '别处改过的书级未知字段')
  assert.deepEqual(final.hostOnly, { retained: true })
  assert.deepEqual(final.entries[7].extensions, { vendor: 'keep' })
})

test('host merge rejects an edit to a UID another writer deleted', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const setup = connectWith(host).window.SillyTavern.getContext()
  const uid = await addNamedEntry(setup, '将被删除', '旧正文')
  const api = connectWith(host).window.SillyTavern.getContext()
  const snapshot = await api.loadWorldInfo('审计书')
  await setup.TavernHelper.deleteLorebookEntries('审计书', [uid])
  snapshot.entries[uid].content = '本调用迟到修改'
  await assert.rejects(api.saveWorldInfo('审计书', snapshot), /其他操作修改/)
  assert.equal((await host.read()).entries[uid], undefined)
})

test('host rejects stale worldbook snapshots after chat, lifecycle or binding changes', async t => {
  await t.test('chat id changes', async t => {
    const host = await createHelperWorldbookHost()
    t.after(host.cleanup)
    const api = connectWith(host, { chatId: 'audit' }).window.SillyTavern.getContext()
    const snapshot = await api.loadWorldInfo('审计书')
    host.chat.id = 'another-chat'
    snapshot.entries[7].content = '不能写入另一聊天'
    await assert.rejects(api.saveWorldInfo('审计书', snapshot), /快照|聊天|切换/)
    assert.equal((await host.read()).entries[7].content, '旧正文')
  })

  await t.test('lifecycle revision changes', async t => {
    const host = await createHelperWorldbookHost()
    t.after(host.cleanup)
    const api = connectWith(host).window.SillyTavern.getContext()
    const snapshot = await api.loadWorldInfo('审计书')
    host.chat.tavernHelperLifecycleRevision = 7
    snapshot.entries[7].content = '旧版本写入'
    await assert.rejects(api.saveWorldInfo('审计书', snapshot), /历史版本|快照|重新读取/)
    assert.equal((await host.read()).entries[7].content, '旧正文')
  })

  await t.test('binding changes or is removed', async t => {
    const host = await createHelperWorldbookHost()
    t.after(host.cleanup)
    const api = connectWith(host).window.SillyTavern.getContext()
    const snapshot = await api.loadWorldInfo('审计书')
    await host.library.setBindings('card.json', [{ kind: 'standalone', path: 'extra.json' }])
    snapshot.entries[7].content = '旧绑定写入'
    await assert.rejects(api.saveWorldInfo('审计书', snapshot), /绑定|快照|只能访问|重新读取/)
    assert.equal((await host.read()).entries[7].content, '旧正文')
  })
})

test('a copied old worldbook document cannot borrow a newer read baseline', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const api = connect(host)
  const old = await api.loadWorldInfo('审计书')
  const copyOfOld = structuredClone(old)
  await api.loadWorldInfo('审计书')
  copyOfOld.entries[7].content = '副本修改'
  await assert.rejects(api.saveWorldInfo('审计书', copyOfOld), /先读取|重新读取/)
  assert.equal((await host.read()).entries[7].content, '旧正文')
})

test('host failures keep the prior baseline and do not pretend a write succeeded', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  let mode = ''
  const run = connectWith(host, {}, message => {
    if (message.method === 'saveTavernWorldInfo' && mode === 'stale') {
      run.reply(message, { updated: false, stale: true })
      return true
    }
    if (message.method === 'saveTavernWorldInfo' && mode === 'network') {
      run.reply(message, '宿主通信失败', false)
      return true
    }
    return false
  })
  const api = run.window.SillyTavern.getContext()
  const book = await api.loadWorldInfo('审计书')
  book.entries[7].content = '第一次失败的修改'
  mode = 'stale'
  await assert.rejects(api.saveWorldInfo('审计书', book), /世界书未保存/)
  assert.equal((await host.read()).entries[7].content, '旧正文')
  mode = 'network'
  await assert.rejects(api.saveWorldInfo('审计书', book), /宿主通信失败/)
  assert.equal((await host.read()).entries[7].content, '旧正文')
  mode = ''
  await api.saveWorldInfo('审计书', book)
  assert.equal((await host.read()).entries[7].content, '第一次失败的修改')
})

test('an unchanged worldbook save succeeds without another disk write', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const api = connect(host)
  const book = await api.loadWorldInfo('审计书')
  book.entries[7].content = '只写一次'
  await api.saveWorldInfo('审计书', book)
  const writes = host.resourceWrites.length
  await api.saveWorldInfo('审计书', book)
  assert.equal(host.resourceWrites.length, writes)
  assert.equal((await host.read()).entries[7].content, '只写一次')
})

test('a worldbook acknowledgement does not discard edits made while the save is in flight', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  let release
  const released = new Promise(resolve => { release = resolve })
  let started
  const waiting = new Promise(resolve => { started = resolve })
  let delayed = false
  const run = connectWith(host, {}, (message, client) => {
    if (message.method !== 'saveTavernWorldInfo' || delayed) return false
    delayed = true
    started()
    released.then(() => host.invoke(message.method, message.args)).then(
      result => client.reply(message, result),
      error => client.reply(message, error.message, false),
    )
    return true
  })
  const api = run.window.SillyTavern.getContext()
  const book = await api.loadWorldInfo('审计书')
  book.entries[7].content = '第一次提交'
  const first = api.saveWorldInfo('审计书', book)
  await waiting
  book.entries[7].content = '保存期间的新修改'
  release()
  await first
  assert.equal(book.entries[7].content, '保存期间的新修改')
  assert.equal((await host.read()).entries[7].content, '第一次提交')
  await api.saveWorldInfo('审计书', book)
  assert.equal((await host.read()).entries[7].content, '保存期间的新修改')
})

test('named bound books in a multi-book binding resolve to their own host resource', async t => {
  const host = await createHelperWorldbookHost(false, true)
  t.after(host.cleanup)
  const api = connect(host)
  const primary = await api.loadWorldInfo('审计书')
  const extra = await api.loadWorldInfo('附加书')
  primary.entries[7].content = '主书改名'
  extra.entries[7].content = '附加书改名'
  await Promise.all([
    api.saveWorldInfo('审计书', primary),
    api.saveWorldInfo('附加书', extra),
  ])
  assert.equal((await host.read()).entries[7].content, '主书改名')
  assert.equal((await host.readExtra()).entries[7].content, '附加书改名')
})

test('Helper resolves a named auxiliary book separately from the merged current book', async t => {
  const host = await createHelperWorldbookHost(true, true)
  t.after(host.cleanup)
  await writeFile(join(host.directory, 'book.json'), JSON.stringify({ ...await host.readExtra(), name: '未绑定书' }))
  host.chat._storageRevision = 1
  const read = name => host.adapter.getWorldbook('audit', name)
  const { window: win } = connectRun(host)
  const st = win.SillyTavern.getContext()
  const contents = book => book.entries.map(entry => entry.content).sort()
  const primary = await read('审计书')
  assert.deepEqual(primary, await read('current'))
  assert.deepEqual(contents(primary.worldbook), ['旧正文', '附加正文'])

  const extra = await read('附加书')
  assert.equal(extra.named, true)
  assert.deepEqual(contents(extra.worldbook), ['附加正文'])
  assert.deepEqual(Array.from(await win.getWorldbook('附加书'), entry => entry.content), ['附加正文'])
  assert.notEqual(extra.worldbook.version, primary.worldbook.version)
  assert.deepEqual(await host.adapter.getWorldbook('audit', '附加书', false, extra.worldbook.version), {
    named: true, worldbook: { name: '附加书', version: extra.worldbook.version, unchanged: true },
  })
  assert.deepEqual(Object.values((await st.loadWorldInfo('审计书')).entries).map(entry => entry.content), ['旧正文'])
  assert.deepEqual(Object.values((await st.loadWorldInfo('附加书')).entries).map(entry => entry.content), ['附加正文'])
  await assert.rejects(read('未绑定书'), { code: 'WORLDBOOK_NOT_BOUND' })

  const patch = { upserts: [{ ...extra.worldbook.entries[0], content: '更新副书' }] }
  await assert.rejects(host.adapter.patchWorldbook('audit', '附加书', {
    ...patch, version: primary.worldbook.version,
  }), /重新读取/)
  await host.adapter.patchWorldbook('audit', '附加书', { ...patch, version: extra.worldbook.version })
  assert.deepEqual(host.resourceWrites, ['extra.json'])
  assert.deepEqual(host.writes, [])
  assert.equal((await host.readExtra()).entries[7].content, '更新副书')
  assert.deepEqual(await read('审计书'), await read('current'))
  assert.deepEqual(contents((await read('current')).worldbook), ['旧正文', '更新副书'])
  assert.deepEqual(contents((await read('附加书')).worldbook), ['更新副书'])
  assert.deepEqual(Array.from(await win.getWorldbook('附加书'), entry => entry.content), ['更新副书'])
})

async function crossCardWorldbookHost(t) {
  const source = { kind: 'card', cardPath: 'other-card.json' }
  const host = await createHelperWorldbookHost(true, true, { additionalCards: {
    [source.cardPath]: { name: '另一角色', character_book: { name: '内嵌副书', entries: [
      { id: 7, content: '内嵌副书正文', keys: ['内嵌'], enabled: true },
    ] } },
  } })
  t.after(host.cleanup)
  const sources = [{ kind: 'card', cardPath: 'card.json' }, source, { kind: 'standalone', path: 'extra.json' }]
  await host.library.setBindings('card.json', sources)
  const rpc = createTemplateHandlers({ tavernScriptHostAdapter: host.adapter })
  return { ...host, source, sources, rpc,
    readNamed: (name, knownVersion) => rpc.getTavernHelperWorldbook({ sessionId: 'audit', name, knownVersion }),
  }
}

test('Helper RPC reads a cross-card embedded auxiliary independently of the merged book', async t => {
  const host = await crossCardWorldbookHost(t)
  await writeFile(join(host.directory, 'book.json'), JSON.stringify({ ...await host.readExtra(), name: '未绑定书' }))
  const { window: win } = connectRun(host)
  const contents = book => book.entries.map(entry => entry.content).sort()
  const primary = await host.readNamed('审计书')
  assert.deepEqual(primary, await host.readNamed('current'))
  assert.deepEqual(contents(primary.worldbook), ['内嵌副书正文', '旧正文', '附加正文'])
  const binding = await host.adapter.readCharacterWorldbooks('audit')
  assert.equal(binding.primary, '审计书')
  assert.deepEqual(binding.additional, ['内嵌副书', '附加书'])
  const standalone = await host.readNamed('附加书')
  assert.equal(standalone.named, true)
  assert.deepEqual(contents(standalone.worldbook), ['附加正文'])
  const st = await host.rpc.loadTavernWorldInfo({ sessionId: 'audit', name: '内嵌副书' })
  assert.equal(st.worldInfo.entries[7].content, '内嵌副书正文')
  const embedded = await host.readNamed('内嵌副书')
  assert.equal(embedded.named, true)
  assert.deepEqual(contents(embedded.worldbook), ['内嵌副书正文'])
  assert.deepEqual(Array.from(await win.getWorldbook('内嵌副书'), entry => entry.content), ['内嵌副书正文'])
  const { version } = embedded.worldbook
  assert.deepEqual(await host.readNamed('内嵌副书', version), {
    named: true, worldbook: { name: '内嵌副书', version, unchanged: true },
  })
  await assert.rejects(host.readNamed('未绑定书'), { code: 'WORLDBOOK_NOT_BOUND' })

  host.chat._storageRevision = 1
  const cardSnapshot = await host.readCard()
  host.chat.cardDefinitionSnapshot = structuredClone(cardSnapshot)
  const write = version => host.rpc.patchTavernHelperWorldbook({ sessionId: 'audit', name: '内嵌副书', patch: {
    version, upserts: [{ ...embedded.worldbook.entries[0], content: '更新内嵌副书' }],
  } })
  await assert.rejects(write(primary.worldbook.version), /重新读取/)
  await write(version)
  await assert.rejects(write(version), /重新读取/)
  assert.deepEqual(host.resourceWrites, [host.source.cardPath])
  assert.deepEqual(host.writes, [])
  assert.deepEqual(host.chat.cardDefinitionSnapshot, cardSnapshot)
  assert.equal((await host.read()).entries[0].content, '旧正文')
  assert.equal((await host.readExtra()).entries[7].content, '附加正文')
  assert.equal((await host.library.get(host.source, { includeGeneration: true })).document.entries[0].content, '更新内嵌副书')
  assert.deepEqual(contents((await host.readNamed('current', primary.worldbook.version)).worldbook), ['旧正文', '更新内嵌副书', '附加正文'])
  assert.deepEqual(await host.readNamed('审计书'), await host.readNamed('current'))
  assert.deepEqual(Array.from(await win.getWorldbook('内嵌副书'), entry => entry.content), ['更新内嵌副书'])
})

test('Helper keeps cross-card auxiliary lookup subject to unique names and v1 opening snapshots', async t => {
  const host = await crossCardWorldbookHost(t)
  const opening = await host.record()
  await writeFile(join(host.directory, 'book.json'), JSON.stringify({ ...await host.readExtra(), name: '内嵌副书' }))
  await host.library.setBindings('card.json', [...host.sources, { kind: 'standalone', path: 'book.json' }])
  await assert.rejects(host.readNamed('内嵌副书'), /世界书名称不唯一/)
  await host.library.setBindings('card.json', host.sources)
  host.chat.openingWorldbookSnapshot = { version: 1, source: opening.source, document: opening.document }
  await assert.rejects(host.readNamed('内嵌副书'), { code: 'WORLDBOOK_NOT_BOUND' })
  await assert.rejects(host.readNamed('附加书'), { code: 'WORLDBOOK_NOT_BOUND' })
  const snapshot = await host.readNamed('current')
  assert.deepEqual(snapshot, await host.readNamed('审计书'))
  assert.deepEqual(snapshot.worldbook.entries.map(entry => entry.content).sort(), ['内嵌副书正文', '旧正文', '附加正文'])
})

test('Helper rejects ambiguous auxiliary names in the live card binding', async t => {
  const host = await createHelperWorldbookHost(true, true)
  t.after(host.cleanup)
  await writeFile(join(host.directory, 'book.json'), JSON.stringify(await host.readExtra()))
  await host.library.setBindings('card.json', [
    { kind: 'card', cardPath: 'card.json' },
    { kind: 'standalone', path: 'extra.json' },
    { kind: 'standalone', path: 'book.json' },
  ])
  await assert.rejects(host.adapter.getWorldbook('audit', '附加书'), /世界书名称不唯一/)
})

test('Helper keeps the opening snapshot isolated while retaining explicit chat book access', async t => {
  const host = await createHelperWorldbookHost(true, true)
  t.after(host.cleanup)
  const opening = await host.record()
  host.chat.openingWorldbookSnapshot = { version: 1, source: opening.source, document: opening.document }
  const extra = await host.readExtra()
  extra.entries[7].content = '副书资料库更新'
  await writeFile(join(host.directory, 'extra.json'), JSON.stringify(extra))
  await assert.rejects(host.adapter.getWorldbook('audit', '附加书'), { code: 'WORLDBOOK_NOT_BOUND' })
  await host.adapter.createWorldbook('audit', '本局专用书', [{ uid: 7, content: '本局内容' }])
  host.chat.chatWorldbook = '本局专用书'
  host.chat.chatWorldbookSource = { kind: 'standalone', path: 'chat-book.json' }

  // A fresh adapter has no tracked book from createWorldbook.
  const adapter = host.makeAdapter()
  const read = name => adapter.getWorldbook('audit', name)
  await assert.rejects(read('附加书'), { code: 'WORLDBOOK_NOT_BOUND' })
  const snapshot = await read('current')
  assert.deepEqual(snapshot, await read('审计书'))
  assert.deepEqual(snapshot.worldbook.entries.map(entry => entry.content).sort(), ['旧正文', '附加正文'])
  const chatBook = await read('本局专用书')
  assert.equal(chatBook.named, true)
  assert.deepEqual(chatBook.worldbook.entries.map(entry => entry.content), ['本局内容'])
})

test("ordinary worldbook RPC and ST save share the resource queue while an edit is writing", async t => {
  let entered, release, replacing
  const queued = new Promise(resolve => { replacing = resolve })
  const writing = new Promise(resolve => { entered = resolve })
  const blocked = new Promise(resolve => { release = resolve })
  let hold = false
  const host = await createHelperWorldbookHost(false, false, { async beforeWorldbookWrite() {
    if (hold) { hold = false; entered(); await blocked }
  }, beforeBoundMutation: replacing })
  t.after(host.cleanup)
  const api = connect(host)
  const uid = await addNamedEntry(api, "普通编辑条目", "旧值")
  const book = await api.loadWorldInfo("审计书")
  const locator = { kind: "standalone", path: "book.json" }
  const { view } = await host.library.get(locator)
  const entry = view.entries.find(row => row.content === '旧值')
  assert.ok(entry)
  hold = true
  const resources = createResourceHandlers({ worldBooks: host.library })
  const regular = resources.updateWorldBook({ source: locator, update: {
    operations: [{ op: "update", ref: entry.ref, patch: { content: "普通编辑保留" } }],
  } })
  await writing
  book.entries[7].content = "兼容编辑保留"
  const compat = api.saveWorldInfo("审计书", book)
  await queued
  release()
  await Promise.all([regular, compat])
  const stored = await host.read()
  assert.equal(stored.entries[uid].content, "普通编辑保留")
  assert.equal(stored.entries[7].content, "兼容编辑保留")
})

test('a queued Helper patch checks its own baseline after an ordinary save commits', async t => {
  const write = pauseWorldbookWrite()
  const queued = Promise.withResolvers()
  const host = await createHelperWorldbookHost(false, false, {
    beforeWorldbookWrite: write.pause,
    beforeBoundMutation: queued.resolve,
  })
  t.after(host.cleanup)
  t.after(write.resume)
  const source = { kind: 'standalone', path: 'book.json' }
  const resources = createResourceHandlers({ worldBooks: host.library })
  const { worldbook } = await host.adapter.getWorldbook('audit', '审计书')
  const { view } = await host.library.get(source)
  const save = resources.updateWorldBook({ source, update: {
    operations: [{ op: 'update', ref: view.entries[0].ref, patch: { content: '资料库的正文' } }],
  } })
  await write.entered
  const patch = host.makeAdapter().patchWorldbook('audit', '审计书', {
    version: worldbook.version, upserts: [{ ...worldbook.entries[0], content: '过期的脚本修改' }],
  })
  const conflict = assert.rejects(patch, /其他操作修改/)
  await queued.promise
  write.resume()
  await Promise.all([save, conflict])
  assert.equal((await host.read()).entries[7].content, '资料库的正文')
  const { worldbook: fresh } = await host.makeAdapter().getWorldbook('audit', '审计书')
  await host.adapter.patchWorldbook('audit', '审计书', {
    version: fresh.version, upserts: [{ ...fresh.entries[0], name: '脚本的标题' }],
  })
  assert.equal((await host.read()).entries[7].content, '资料库的正文')
  assert.equal((await host.read()).entries[7].comment, '脚本的标题')
})

test('a host ST save reports its own commit even when the workbench saves before the response', async t => {
  const response = pauseWorldbookWrite()
  const host = await createHelperWorldbookHost(false, false, { recordResourceSave: response.pause })
  t.after(host.cleanup)
  t.after(response.resume)
  const editor = await host.adapter.loadWorldInfo('audit', '审计书')
  const desired = structuredClone(editor.worldInfo)
  desired.entries[7].disable = true
  const save = host.adapter.saveWorldInfo('audit', '审计书', desired, editor.worldInfo, editor.snapshot)
  await response.entered
  const source = { kind: 'standalone', path: 'book.json' }
  const { view } = await host.library.get(source)
  await createResourceHandlers({ worldBooks: host.library }).updateWorldBook({ source, update: {
    operations: [{ op: 'update', ref: view.entries[0].ref, patch: { comment: 'saved later' } }],
  } })
  response.resume()
  const receipt = await save
  assert.equal(receipt.worldInfo.entries[7].disable, true)
  assert.equal(receipt.worldInfo.entries[7].comment, editor.worldInfo.entries[7].comment)
  assert.equal((await host.read()).entries[7].comment, 'saved later')
})

test('workbench rename and deletion reject an old revision after an ST write', async t => {
  const host = await createHelperWorldbookHost(false, false, { withMetadata: true })
  t.after(host.cleanup)
  const source = { kind: 'standalone', path: 'book.json' }
  const resources = createResourceHandlers({ worldBooks: host.library })
  const { revision } = await host.library.get(source)
  const api = connect(host)
  const editor = await api.loadWorldInfo('审计书')
  editor.entries[7].content = 'native save'
  await api.saveWorldInfo('审计书', editor)
  await assert.rejects(host.library.rename(source, 'moved.json', revision), { code: 'REVISION_CONFLICT' })
  await assert.rejects(resources.deleteWorldBook({ source, expectedRevision: revision }), { code: 'REVISION_CONFLICT' })
  assert.equal((await host.read()).entries[7].content, 'native save')
  const current = await host.library.revision(source)
  await resources.deleteWorldBook({ source, expectedRevision: current })
  await assert.rejects(host.read(), { code: 'ENOENT' })
})

test('host ST snapshots and Helper patches expire when a library book is recreated with the same contents', async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const source = { kind: 'standalone', path: 'book.json' }
  const original = await host.read()
  const nativeEditor = await host.adapter.loadWorldInfo('audit', '审计书')
  const { worldbook } = await host.adapter.getWorldbook('audit', '审计书')
  const resources = createResourceHandlers({ worldBooks: host.library })
  await resources.deleteWorldBook({ source })
  await writeFile(join(host.directory, source.path), JSON.stringify(original))

  const latest = host.makeAdapter()
  const desired = structuredClone(nativeEditor.worldInfo)
  desired.entries[7].content = 'stale native edit'
  await assert.rejects(latest.saveWorldInfo('audit', '审计书', desired, nativeEditor.worldInfo, nativeEditor.snapshot), /存储资源已变化/)
  const upserts = [{ ...worldbook.entries[0], content: 'latest Helper edit' }]
  await assert.rejects(latest.patchWorldbook('audit', '审计书', { version: worldbook.version, upserts }), /其他操作修改/)
  assert.deepEqual(await host.read(), original)
  const fresh = await latest.getWorldbook('audit', '审计书')
  await latest.patchWorldbook('audit', '审计书', { version: fresh.worldbook.version, upserts })
  assert.equal((await host.read()).entries[7].content, 'latest Helper edit')
})

test('a failed local fork save preserves both copies, and retry writes only the chat snapshot', async t => {
  let fail = true
  const host = await createHelperWorldbookHost(false, false, {
    beforeChatWrite() {
      if (fail) throw new Error('injected fork write failure')
    },
  })
  t.after(host.cleanup)
  const original = await host.read()
  const initial = structuredClone(original)
  initial.entries[7].content = 'existing local fork'
  host.chat.openingWorldbookSnapshot = { version: 1, source: { kind: 'standalone', path: 'book.json' }, document: initial }
  const editor = await host.adapter.loadWorldInfo('audit', '审计书')
  const desired = structuredClone(editor.worldInfo)
  desired.entries[7].content = 'new local text'
  const save = () => host.adapter.saveWorldInfo('audit', '审计书', desired, editor.worldInfo, editor.snapshot)
  await assert.rejects(save(), /injected fork write failure/)
  assert.equal(host.chat.openingWorldbookSnapshot.document.entries[7].content, 'existing local fork')
  assert.deepEqual(await host.read(), original)
  await assert.rejects(host.readChat(), { code: 'ENOENT' })

  fail = false
  await save()
  const latest = host.makeAdapter()
  const { worldbook } = await latest.getWorldbook('audit', '审计书')
  await latest.patchWorldbook('audit', '审计书', {
    version: worldbook.version, upserts: [{ ...worldbook.entries[0], name: 'local title' }],
  })
  const { document } = (await host.readChat()).openingWorldbookSnapshot
  assert.equal(document.entries[7].content, 'new local text')
  assert.equal(document.entries[7].comment, 'local title')
  assert.deepEqual(await host.read(), original)
  assert.deepEqual(host.resourceWrites, [])
})

for (const route of ['ST', 'Helper']) {
  test(`a replaced constituent invalidates the merged view before the first local fork (${route})`, async t => {
    const host = await createHelperWorldbookHost(false, true, { withMetadata: true })
    t.after(host.cleanup)
    const source = { kind: 'standalone', path: 'book.json' }
    const original = await host.read()
    const native = await host.adapter.loadWorldInfo('audit', 'current')
    const helper = (await host.adapter.getWorldbook('audit', 'current')).worldbook
    await host.library.remove(source)
    await writeFile(join(host.directory, source.path), JSON.stringify(original))
    await host.library.setBindings('card.json', [source, { kind: 'standalone', path: 'extra.json' }])
    const save = (editor, contents) => {
      if (route === 'Helper') {
        const entry = editor.entries.find(entry => entry.uid === helper.entries.find(row => row.content === '旧正文').uid)
        return host.adapter.patchWorldbook('audit', 'current', {
          version: editor.version, upserts: [{ ...entry, content: contents }],
        })
      }
      const desired = structuredClone(editor.worldInfo)
      desired.entries[7].content = contents
      return host.adapter.saveWorldInfo('audit', 'current', desired, editor.worldInfo, editor.snapshot)
    }
    const read = () => route === 'ST' ? host.adapter.loadWorldInfo('audit', 'current')
      : host.adapter.getWorldbook('audit', 'current').then(result => result.worldbook)
    await assert.rejects(save(route === 'ST' ? native : helper, 'stale'), /重新读取/)
    await assert.rejects(host.readChat(), { code: 'ENOENT' })
    const initial = await save(await read(), 'local one')
    const receipt = route === 'ST' ? initial : { ...await read(), ...initial.worldbook }
    await save(receipt, 'local two')
    assert.equal((await host.readChat()).openingWorldbookSnapshot.document.entries[7].content, 'local two')
    assert.deepEqual(await host.read(), original)
  })
}

test("local worldinfo preserves explicit local access and rejects an outdated document", async t => {
  const host = await createHelperWorldbookHost()
  t.after(host.cleanup)
  const run = connectRun(host)
  const win = run.window
  await win.createWorldbook("本地书", [{ uid: "7", content: "旧正文" }])
  const st = win.SillyTavern.getContext()
  const saved = await st.loadWorldInfo("本地书")
  saved.entries[7].key = ["修改原生触发词"]
  await st.saveWorldInfo("本地书", saved)
  assert.equal((await win.getWorldbook("本地书"))[0].strategy.keys[0], "修改原生触发词")
  await win.setLorebookEntries("本地书", [{ uid: "7", content: "新正文" }])
  saved.entries[7].content = "迟到的覆盖"
  await assert.rejects(st.saveWorldInfo("本地书", saved), /其他操作修改/)
  assert.equal((await win.getWorldbook("本地书"))[0].content, "新正文")
})
