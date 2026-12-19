import assert from 'node:assert/strict'
import fs, { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { gunzipSync } from 'node:zlib'

import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'

async function temporary() {
  return await mkdtemp(path.join(os.tmpdir(), 'dsh-tavern-chat-journal-'))
}

function bump(store, chatId, mutate, metadata) {
  return store.update(chatId, function (chat) {
    const next = chat === undefined ? { id: chatId, messages: [], _storageRevision: 0 } : chat
    mutate(next)
    next._storageRevision += 1
    return next
  }, metadata)
}

for (const sealed of [false, true]) test(`损坏的新快照从旧快照与日志恢复，sealed=${sealed}`, async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createChatJournalStore({ dataRoot: root, frameLimit: sealed ? 1 : 200 })
  await bump(store, 'chat', chat => { chat.counter = 1 })
  await bump(store, 'chat', chat => { chat.counter = 2 })
  const broken = path.join(root, 'chats/chat/snapshots/000000000002.json')
  await writeFile(broken, '{"id":"chat",')
  const recovered = createChatJournalStore({ dataRoot: root, logger: { warn() {} } })
  assert.equal((await recovered.read('chat')).counter, 2)
  assert.equal((await recovered.readRevision('chat', 2)).counter, 2)
  assert.equal(await readFile(broken, 'utf8'), '{"id":"chat",')
  await bump(recovered, 'chat', chat => { chat.counter++ })
  assert.equal((await createChatJournalStore({ dataRoot: root, logger: { warn() {} } }).read('chat')).counter, 3)
})

for (const broken of [false, true]) test(`半迁移目录仍可读取旧存档并完成迁移，broken=${broken}`, async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'chats/chat/journals'), { recursive: true })
  await mkdir(path.join(root, 'chats/chat/snapshots'), { recursive: true })
  const legacy = path.join(root, 'chats/chat.json')
  await writeFile(legacy, JSON.stringify({ id: 'chat', _storageRevision: 5, counter: 5 }))
  if (broken) await writeFile(path.join(root, 'chats/chat/snapshots/000000000005.json'), '{')
  const store = createChatJournalStore({ dataRoot: root, logger: { warn() {} } })
  assert.equal((await store.read('chat')).counter, 5)
  // A cached legacy fallback must notice external changes despite the directory.
  await writeFile(legacy, JSON.stringify({ id: 'chat', _storageRevision: 5, counter: 50 }))
  assert.equal((await store.read('chat')).counter, 50)
  await bump(store, 'chat', chat => { chat.counter++ })
  const restarted = createChatJournalStore({ dataRoot: root })
  assert.equal((await restarted.read('chat')).counter, 51)
  assert.equal((await restarted.readRevision('chat', 5)).counter, 50)
  await assert.rejects(access(legacy), { code: 'ENOENT' })
})

test('损坏快照缺少完整重放链时拒绝静默退回旧状态', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createChatJournalStore({ dataRoot: root, logger: { warn() {} } })
  await bump(store, 'chat', chat => { chat.counter = 1 })
  await writeFile(path.join(root, 'chats/chat/snapshots/000000000003.json'), '{')
  await assert.rejects(store.read('chat'), /snapshot|快照|revision/)
})

for (const compressed of [false, true]) for (const phase of ['create', 'migrate', 'rotate']) test(`快照发布前进程中断可恢复：${phase}, compressed=${compressed}`, { timeout: 10000 }, async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const original = { id: 'chat', _storageRevision: 1, counter: 1 }
  if (compressed) original.payload = '完整历史变量'.repeat(10000)
  await mkdir(path.join(root, 'chats'), { recursive: true })
  if (phase === 'migrate') await writeFile(path.join(root, 'chats/chat.json'), JSON.stringify(original))
  if (phase === 'rotate') await createChatJournalStore({ dataRoot: root }).update('chat', () => original)
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (from.includes('.staging-')) {
        setInterval(() => {}, 1000);
        process.send({ staged: from });
        await new Promise(() => {});
      }
      return rename(from, to);
    };
    syncBuiltinESMExports();
    const { createChatJournalStore } = await import(${JSON.stringify(new URL('../tavern-plugin/lib/domain/chat-journal-store.js', import.meta.url).href)});
    await createChatJournalStore({ dataRoot: ${JSON.stringify(root)}, frameLimit: 1 }).update('chat', chat => ({
      id: 'chat', _storageRevision: (chat?._storageRevision || 0) + 1, counter: (chat?.counter || 0) + 1,
      ...(${compressed} ? { payload: '完整历史变量'.repeat(10000) } : {})
    }));
  `], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL') })
  const [message] = await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(([code]) => { throw new Error('writer exited before staging: ' + code) })
  ])
  const staged = await readFile(message.staged)
  assert.equal(JSON.parse(compressed ? gunzipSync(staged).toString() : staged.toString()).id, 'chat')
  assert.equal(child.exitCode, null, 'staging writer must stay alive until interrupted')
  const stopped = once(child, 'exit')
  child.kill('SIGKILL')
  await stopped
  const restarted = createChatJournalStore({ dataRoot: root })
  const recovered = await restarted.read('chat')
  assert.equal(recovered?.counter, phase === 'create' ? undefined : phase === 'rotate' ? 2 : 1)
  await bump(restarted, 'chat', chat => { chat.counter = 9 })
  assert.equal((await createChatJournalStore({ dataRoot: root }).read('chat')).counter, 9)
})

test('旧 Chat 第一次更新时惰性迁移并保留可读备份', async function (t) {
  const root = await temporary()
  t.after(async function () { await rm(root, { recursive: true, force: true }) })
  await mkdir(path.join(root, 'chats'), { recursive: true })
  await writeFile(path.join(root, 'chats/chat-old.json'), JSON.stringify({ id: 'chat-old', messages: [{ text: '旧正文' }], posture: '旧状态', _storageRevision: 4 }))
  const store = createChatJournalStore({ dataRoot: root, now: () => 12345 })
  assert.equal((await store.read('chat-old')).posture, '旧状态')

  await bump(store, 'chat-old', function (chat) { chat.posture = '新状态' }, { source: 'settlement.commit' })

  assert.equal((await store.read('chat-old')).posture, '新状态')
  assert.equal(JSON.parse(await readFile(path.join(root, 'chats/chat-old.legacy-12345.json'), 'utf8')).posture, '旧状态')
  assert.deepEqual(await readdir(path.join(root, 'chats/chat-old/snapshots')), ['000000000004.json'])
})

test('损坏的最后一行被明确警告并保留此前 revision', async function (t) {
  const root = await temporary()
  t.after(async function () { await rm(root, { recursive: true, force: true }) })
  const warnings = []
  const store = createChatJournalStore({ dataRoot: root, logger: { warn(...args) { warnings.push(args.join(' ')) } } })
  await bump(store, 'chat-1', function (chat) { chat.counter = 1 })
  await bump(store, 'chat-1', function (chat) { chat.counter = 2 })
  const journal = path.join(root, 'chats/chat-1/journals/000000000002-open.jsonl')
  await writeFile(journal, (await readFile(journal, 'utf8')) + '{"revision":3')

  const restarted = createChatJournalStore({ dataRoot: root, logger: { warn(...args) { warnings.push(args.join(' ')) } } })
  assert.equal((await restarted.read('chat-1')).counter, 2)
  assert.match(warnings.join('\n'), /尾行损坏/)

  await bump(restarted, 'chat-1', function (chat) { chat.counter = 3 })
  const afterRepair = createChatJournalStore({ dataRoot: root })
  assert.equal((await afterRepair.read('chat-1')).counter, 3)
})

test('连续小写入的重放只复制一次完整人物卡，历史 revision 保持隔离', async function (t) {
  const root = await temporary()
  t.after(async function () { await rm(root, { recursive: true, force: true }) })
  const store = createChatJournalStore({ dataRoot: root })
  await bump(store, 'chat-large', chat => { chat.cardPayload = 'unchanged-card'.repeat(1000); chat.counter = 0 })
  for (let index = 1; index <= 20; index++) await bump(store, 'chat-large', chat => { chat.counter = index })
  const clone = globalThis.structuredClone
  let fullCopies = 0
  t.mock.method(globalThis, 'structuredClone', function (value, options) {
    if (value?.cardPayload) fullCopies++
    return clone(value, options)
  })
  const latest = await store.read('chat-large')
  assert.equal(latest.counter, 20)
  assert.ok(fullCopies <= 1, `完整人物卡被复制了 ${fullCopies} 次`)
  const historical = await store.readRevision('chat-large', 11)
  assert.equal(historical.counter, 10)
  historical.cardPayload = 'changed locally'
  assert.equal(latest.cardPayload, 'unchanged-card'.repeat(1000))
})

test('缓存切片使用 JSON 容器拷贝并保持返回值隔离', async t => {
  const root=await temporary();t.after(()=>rm(root,{recursive:true,force:true}))
  const store=createChatJournalStore({dataRoot:root})
  await bump(store,'sliced',chat=>{chat.messages.push({role:'assistant',text:'stored'});chat.cardPayload='SLICE-PAYLOAD'})
  await store.read('sliced')
  t.mock.method(globalThis,'structuredClone',()=>{throw new Error('normalized JSON slice must not use structuredClone')})
  const selected=await store.readSlice('sliced',[0])
  assert.equal(selected.chat.messages[0].text,'stored')
  selected.chat.messages[0].text='outside';selected.chat.cardPayload='outside'
  const latest=await store.read('sliced')
  assert.equal(latest.messages[0].text,'stored')
  assert.equal(latest.cardPayload,'SLICE-PAYLOAD')
})

test('normalized update returns stay detached from drafts and durable state', async t => {
  const root=await temporary()
  t.after(()=>rm(root,{recursive:true,force:true}))
  const store=createChatJournalStore({dataRoot:root})
  let draft
  const created=await store.update('normalized',()=>({id:'normalized',_storageRevision:1,
    values:{missing:undefined,nan:NaN,date:new Date('2020-01-01T00:00:00Z')},rows:[undefined,Infinity], keys:JSON.parse('{"__proto__":{"safe":true},"constructor":{"label":"own"}}')}))
  assert.deepEqual(created.values,{nan:null,date:'2020-01-01T00:00:00.000Z'})
  assert.deepEqual(created.rows,[null,null])
  assert.equal(Object.hasOwn(created.keys,'__proto__'),true)
  assert.equal(Object.getPrototypeOf(created.keys),Object.prototype)
  created.keys.__proto__.safe=false
  assert.equal((await store.read('normalized')).keys.__proto__.safe,true)
  created.values.nan=100
  const saved=await store.update('normalized',current=>{
    draft=current;current._storageRevision++
    current.values.extra={toJSON(){return {normalized:true}}}
    return current
  })
  assert.deepEqual(saved.values.extra,{normalized:true})
  assert.equal(saved.values.nan,null)
  draft.values.nan=200
  saved.values.extra.normalized=false
  const expected=await store.read('normalized')
  assert.equal(expected.values.nan,null)
  assert.deepEqual(expected.values.extra,{normalized:true})
  assert.deepEqual(await createChatJournalStore({dataRoot:root}).read('normalized'),expected)
})

test('增量写入的 undefined 与磁盘 JSON 一致，后续完整保存和冷读取不会损坏存档', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createChatJournalStore({ dataRoot: root })
  await bump(store, 'chat', chat => { chat.delivery = {}; chat.flags = [1] })
  await store.patch('chat', 1, [
    {op:'set',path:['delivery'],value:{taskId:'task',posture:undefined}},
    {op:'set',path:['_storageRevision'],value:2}
  ])
  // Mirrors a full display capture after a fast background checkpoint.
  await bump(store, 'chat', chat => { chat.caption='rendered' })
  const cold = createChatJournalStore({ dataRoot: root })
  assert.deepEqual((await cold.read('chat')).delivery,{taskId:'task'})
  await store.patch('chat',3,[
    {op:'set',path:['delivery','posture'],value:undefined},
    {op:'set',path:['delivery','taskId'],value:undefined},
    {op:'set',path:['flags',0],value:undefined},
    {op:'set',path:['_storageRevision'],value:4}
  ])
  const hot=await store.read('chat'), restored=await createChatJournalStore({dataRoot:root}).read('chat')
  assert.deepEqual(restored,hot)
  assert.deepEqual(restored.delivery,{})
  assert.deepEqual(restored.flags,[null])
})

test('并发冷读只物化一次，外部变版后重新合并读取且副本隔离', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const writer = createChatJournalStore({ dataRoot: root })
  await bump(writer, 'parallel', chat => { chat.cardPayload = 'PARALLEL-COLD-PAYLOAD'; chat.counter = 1 })
  const reader = createChatJournalStore({ dataRoot: root })
  const parse = JSON.parse
  let parses = 0
  t.mock.method(JSON, 'parse', (text, ...args) => {
    if (String(text).includes('PARALLEL-COLD-PAYLOAD')) parses++
    return parse(text, ...args)
  })
  const readBatch = () => Promise.all(Array.from({ length: 20 }, () => reader.read('parallel')))
  const copies = await readBatch()
  assert.equal(parses, 1, '同版本并发读不应重复解析完整快照')
  copies[0].counter = 99
  assert.equal(copies[1].counter, 1)
  await bump(writer, 'parallel', chat => { chat.counter = 2 })
  parses = 0
  assert.ok((await readBatch()).every(chat => chat.counter === 2))
  assert.equal(parses, 1)
})

test('并发物化失败不会留下拒绝的 Promise，修复磁盘后可重读', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const writer = createChatJournalStore({ dataRoot: root })
  await bump(writer, 'retry-read', chat => { chat.counter = 1 })
  const file = path.join(root, 'chats/retry-read/snapshots/000000000001.json')
  const good = await readFile(file)
  await writeFile(file, '{broken')
  const reader = createChatJournalStore({ dataRoot: root, logger: { warn() {} } })
  const failures = await Promise.allSettled(Array.from({ length: 5 }, () => reader.read('retry-read')))
  assert.ok(failures.every(result => result.status === 'rejected'))
  await writeFile(file, good)
  assert.equal((await reader.read('retry-read')).counter, 1)
})

test('原生多楼层共享子树估算体积不重复累加，命中 readCache 不反复物化', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const writer = createChatJournalStore({ dataRoot: root, newConversations: true, compatibleStorage: false })
  const sharedVars = { stat_data: { lore: 'L'.repeat(16000), hp: 100 }, schema: { hp: 'number' } }
  const messages = Array.from({ length: 24 }, (_, index) => ({
    role: 'assistant',
    turn: index + 1,
    text: 'floor-' + index,
    swipeId: 0,
    variables: [structuredClone(sharedVars)]
  }))
  await writer.update('shared-floors', () => ({ id: 'shared-floors', _storageRevision: 1, mode: 'story', messages }))
  // 未去重时 24 层 × ~32KB ≈ 768KB 远超 160KB 上限；去重共享子树后实际估算仅 ~50KB，应能稳定命中缓存。
  let nativeReads = 0
  const reader = createChatJournalStore({
    dataRoot: root,
    newConversations: true,
    compatibleStorage: false,
    cacheMaxBytes: 160 * 1024,
    allowPinned: false,
    onNativeIO: event => { if (event.kind === 'phase' && event.name === 'chat.native.messages') nativeReads++ }
  })
  const first = await reader.read('shared-floors')
  const second = await reader.read('shared-floors')
  assert.equal(nativeReads, 1, '共享子树去重后应留在 readCache，二次读取不再物化')
  assert.equal(first.messages.length, 24)
  first.messages[0].variables[0].stat_data.hp = 1
  assert.equal(second.messages[0].variables[0].stat_data.hp, 100, 'read() 返回值仍彼此隔离')
})

test('桌面端活跃超大存档在 readCache 钉住一份避免缓存雪崩，切换会话时自动淘汰', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const writer = createChatJournalStore({ dataRoot: root, newConversations: true, compatibleStorage: false })
  await writer.update('small', () => ({ id: 'small', _storageRevision: 1, mode: 'story', messages: [{ role: 'assistant', text: 'hi' }] }))
  await writer.update('huge', () => ({ id: 'huge', _storageRevision: 1, mode: 'story', messages: [{ role: 'assistant', text: 'H'.repeat(8000) }] }))
  let hugeMaterializes = 0
  let smallMaterializes = 0
  const reader = createChatJournalStore({
    dataRoot: root,
    newConversations: true,
    compatibleStorage: false,
    cacheMaxBytes: 4096,
    allowPinned: true,
    onNativeIO: event => {
      if (event.kind === 'phase' && event.name === 'chat.native.messages') {
        if (event.chatId === 'huge') hugeMaterializes++
        if (event.chatId === 'small') smallMaterializes++
      }
    }
  })
  await reader.read('small')
  assert.equal(smallMaterializes, 1)
  // 读入超大活跃存档：钉住一份，同时清掉旧的 small 缓存，避免堆里同时留多份。
  await reader.read('huge')
  await reader.read('huge')
  assert.equal(hugeMaterializes, 1, '超大活跃存档钉住后不应重复物化')
  // 切回 small 时，应重读 small 并自然淘汰之前的超大存档。
  await reader.read('small')
  assert.equal(smallMaterializes, 2, '钉住超大存档时已释放之前的普通缓存')
  await reader.read('huge')
  assert.equal(hugeMaterializes, 2, '切回其他存档后超大存档已被淘汰')
})

test('readReadOnly 返回可写头与深度冻结且共享子树的楼层，不破坏后续 read/patch 隔离', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const writer = createChatJournalStore({ dataRoot: root, newConversations: true, compatibleStorage: false })
  const shared = { stat_data: { region: { lore: 'S'.repeat(8000), hp: 100 } }, schema: { hp: 'number' } }
  await writer.update('ro-chat', () => ({
    id: 'ro-chat',
    _storageRevision: 1,
    mode: 'story',
    messages: [
      { role: 'assistant', turn: 1, text: 'floor-1', swipeId: 0, variables: [structuredClone(shared)] },
      { role: 'assistant', turn: 2, text: 'floor-2', swipeId: 0, variables: [structuredClone(shared)] }
    ]
  }))
  const reader = createChatJournalStore({ dataRoot: root, newConversations: true, compatibleStorage: false })
  const ro = await reader.readReadOnly('ro-chat')
  assert.equal(Object.isFrozen(ro.messages), true)
  assert.equal(Object.isFrozen(ro.messages[0].variables[0].stat_data), true)
  assert.equal(ro.messages[0].variables[0].stat_data.region, ro.messages[1].variables[0].stat_data.region, '跨楼层共享子树保持引用共享')
  // 头部字段可被 normalizeChat 正常写回
  ro.requestMode = 'dsh'
  assert.equal(ro.requestMode, 'dsh')
  // 后续 patch 与 read 仍完全正常且返回可变副本
  await reader.patch('ro-chat', 1, [
    { op: 'set', path: ['messages', 1, 'variables', 0, 'stat_data', 'region', 'hp'], value: 42 },
    { op: 'set', path: ['_storageRevision'], value: 2 }
  ])
  const mutable = await reader.read('ro-chat')
  assert.equal(mutable.messages[0].variables[0].stat_data.region.hp, 100)
  assert.equal(mutable.messages[1].variables[0].stat_data.region.hp, 42)
  mutable.messages[1].variables[0].stat_data.region.hp = 999
  assert.equal((await reader.read('ro-chat')).messages[1].variables[0].stat_data.region.hp, 42)
})

test('update 仅改头部字段后 readCache 与 readWindow(readOnly) 均保持跨楼层子树共享', async t => {
  const root = await temporary()
  t.after(() => rm(root, { recursive: true, force: true }))
  const store = createChatJournalStore({ dataRoot: root, newConversations: true, compatibleStorage: false })
  const shared = { stat_data: { region: { lore: 'U'.repeat(8000), hp: 100 } }, schema: { hp: 'number' } }
  await store.update('update-share', () => ({
    id: 'update-share',
    _storageRevision: 1,
    mode: 'story',
    messages: [
      { role: 'assistant', turn: 1, text: 'f1', swipeId: 0, variables: [structuredClone(shared)] },
      { role: 'assistant', turn: 2, text: 'f2', swipeId: 0, variables: [structuredClone(shared)] }
    ]
  }))
  const cold = createChatJournalStore({ dataRoot: root, newConversations: true, compatibleStorage: false })
  const returned = await cold.update('update-share', chat => {
    chat._storageRevision = 2
    chat.note = 'header-only'
    return chat
  })
  assert.equal(returned.note, 'header-only')
  // 返回值与缓存隔离，且缓存内跨楼层共享子树未被整档拷贝打散
  returned.messages[0].variables[0].stat_data.region.hp = 7
  const ro = await cold.readReadOnly('update-share')
  assert.equal(ro.note, 'header-only')
  assert.equal(ro.messages[0].variables[0].stat_data.region.hp, 100)
  assert.equal(ro.messages[0].variables[0].stat_data.region, ro.messages[1].variables[0].stat_data.region)

  const win = await cold.readWindow('update-share', { limit: 10, readOnly: true })
  assert.equal(Object.isFrozen(win.chat.messages), true)
  assert.equal(win.chat.messages[0].variables[0].stat_data.region, win.chat.messages[1].variables[0].stat_data.region)
})
