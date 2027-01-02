// Manual benchmark against a checkout with the normal plugin and rescue entry points.
// Run "seed" once in a fresh synthetic home, then "save", "import", "rpc" and "rescue"
// in separate Node processes against that home. DSH_BOOT_MODULE selects a local
// host dependency tree. The benchmark neither starts a server nor calls a model.
import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { monitorEventLoopDelay, performance } from 'node:perf_hooks'
import { setTimeout } from 'node:timers/promises'
import path from 'node:path'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { pathToFileURL } from 'node:url'

const [repo, home, mode, textBytes = '76000'] = process.argv.slice(2)
assert.ok(repo && home && ['seed', 'save', 'import', 'rpc', 'rescue'].includes(mode),
  'Usage: node long-save-export.mjs <repo> <new synthetic home> <seed|save|import|rpc|rescue> [bytes per reply for seed]')
const from = file => import(pathToFileURL(path.resolve(repo, file)))
const domain = file => from('tavern-plugin/lib/domain/' + file + '.js')
const dataRoot = path.join(home, 'profile-data/tavern/data')
const sessionId = 'synthetic-export'
const chatId = 'chat-synthetic'
const sessionPath = path.join(dataRoot, '../sessions/project', sessionId, 'session.jsonl')
const marker = path.join(home, 'synthetic-export-fixture')

async function seed() {
  // Refuse to seed over any existing home.
  await mkdir(home)
  const { createChatJournalStore } = await domain('chat-journal-store')
  const { createFileResourceStore } = await domain('file-resources')
  const resources = createFileResourceStore({ dataRoot })
  const card = { name: 'Synthetic', first_mes: 'Welcome' }
  const cardPath = await resources.importCard({ kind: 'text', name: 'synthetic.json', text: JSON.stringify(card) },
    { kind: 'card-workspace', version: 1, raw: card, draft: card })
  const store = createChatJournalStore({ dataRoot, newConversations: true, conversationFormat: 3, backgroundSnapshots: false })
  const chat = { id: chatId, sessionId, mode: 'story', cardPath, cardName: 'Synthetic', title: 'Long fixture',
    messages: [], timeline: { schemaVersion: 1, revision: 0, branchId: 'story-main', checkpoints: [], operations: {} } }
  const events = []
  const addEvent = (type, data) => events.push({ seq: events.length, type, data })
  const append = (role, turn, text, extra = {}) => {
    const uid = role + '-' + turn
    chat.messages.push({ uid, role, turn, text, ...extra })
    addEvent(role + '/message', { id: uid, role, turn, content: [{ type: 'text', text }] })
  }
  const commit = () => store.update(chatId, previous => ({ ...chat, _storageRevision: (previous?._storageRevision ?? 0) + 1 }))
  try {
    for (let turn = 1; turn <= 72; turn++) {
      const id = 'op-' + turn
      if (turn >= 33) chat.timeline.operations[id] = { id, turn, kind: 'body', status: 'running' }
      const before = turn >= 33 ? (await commit())._storageRevision : null
      const text = createHash('shake256', { outputLength: Number(textBytes) }).update(String(turn)).digest('base64')
      addEvent('turn/start', { turn })
      if (turn > 1) append('user', turn, 'Continue ' + turn)
      append('assistant', turn, text, { swipes: [text, text.slice(0, 28000) + ' Alternate.'], swipeIndex: 0 })
      addEvent('turn/end', { turn })
      chat.timeline.revision = turn
      if (before !== null) {
        const round = chat.timeline.operations[id]
        chat.timeline.checkpoints.push({ id: 'point-' + turn, turn, beforeRevision: before, afterRevision: before + 1, operationId: id })
        round.status = 'completed'
        round.background = { role: 'settlement', phase: 'pending' }
        await commit()
        round.background.phase = 'completed'
        round.settledRevision = before + 2
      }
      await commit()
    }
  } finally { await store.closeAll() }

  await mkdir(path.dirname(sessionPath), { recursive: true })
  await writeFile(sessionPath, [{ id: sessionId, version: 1, inheritedEventCount: 0 }, ...events].map(row => JSON.stringify(row)).join('\n') + '\n')
  await writeFile(path.join(dataRoot, 'index.json'), JSON.stringify({ chats: [{ id: chatId, sessionId, cardPath, mode: chat.mode, title: chat.title }] }))
  await writeFile(path.join(dataRoot, 'sessions.json'), JSON.stringify({ [sessionId]: chatId }))
  await writeFile(marker, cardPath)
  console.log({ chatBytes: Buffer.byteLength(JSON.stringify(chat)), sqliteBytes: (await stat(path.join(dataRoot, 'chats', chatId, 'chat.sqlite'))).size })
}

// maxRSS includes host startup. Sample process-wide RSS from a separate
// thread so synchronous JSON, SQLite and compression work cannot hide peaks.
async function startSampler() {
  const state = new Int32Array(new SharedArrayBuffer(8))
  const worker = new Worker(`
    const { workerData, parentPort } = require('node:worker_threads')
    parentPort.postMessage('ready')
    setInterval(() => {
      if (!Atomics.load(workerData, 0)) return
      const rssKiB = Math.ceil(process.memoryUsage.rss() / 1024)
      if (rssKiB > Atomics.load(workerData, 1)) Atomics.store(workerData, 1, rssKiB)
    }, 2)
  `, { eval: true, workerData: state })
  await once(worker, 'message')
  return {
    begin() { Atomics.store(state, 0, 1) },
    end() {
      Atomics.store(state, 0, 0)
      return Math.max(process.memoryUsage.rss(), Atomics.load(state, 1) * 1024)
    },
    close: () => worker.terminate()
  }
}

async function run() {
  assert.equal(path.resolve(process.env.DSH_HOME || '/'), path.resolve(home))
  const cardPath = await readFile(marker, 'utf8')
  const selection = { cards: [cardPath], chats: [chatId] }
  let host, action
  if (mode === 'rescue') {
    const { exportRescueBundle } = await from('tavern-plugin/lib/rescue-export.mjs')
    action = () => exportRescueBundle({ dshHome: home, sourceRoot: repo,
      outFile: path.join(home, 'export.dshtransfer'), selection, includeImages: false })
  } else {
    const { createPluginHost } = await from('tests/fixtures/plugin-host.mjs')
    host = await createPluginHost({ provide: { appReady: { onReady: () => () => {} } } })
    host.services.get('sessions').flush = async () => {}
    host.services.set('sessionPersistence', {
      open: async () => {
        const [header, ...events] = (await readFile(sessionPath, 'utf8')).trimEnd().split('\n').map(JSON.parse)
        return { header, inheritedEventCount: 0, read: async () => ({ events }), close: async () => {} }
      }
    })
    action = mode === 'save'
      ? () => host.rpc('exportGameSave', { sessionId, images: false, delivery: 'url' })
      : () => host.rpc('createTransferExport', { selection, includeImages: false, exportId: 'benchmark' })
  }
  const saveFile = path.join(home, 'long.dshsave')
  if (mode === 'import') {
    host.services.get('agents').create = async ({ sessionId, seed, meta }) => ({
      agent: { session: { header: { id: sessionId, cwd: meta.cwd }, inheritedEventCount: seed.length, events: seed } },
      dispose: async () => {}
    })
    if (process.env.BENCH_UPLOAD === '1') {
      const { createUploads } = await domain('uploads')
      const { id, size } = await createUploads({ root: dataRoot }).receive(createReadStream(saveFile))
      action = async () => ({ ...await host.rpc('importGameSave', { uploadId: id }), bytes: size })
    } else {
      const bytes = await readFile(saveFile)
      action = async () => ({ ...await host.rpc('importGameSave', { fileB64: bytes.toString('base64') }), bytes: bytes.length })
    }
  }
  const sampler = await startSampler()
  const delay = monitorEventLoopDelay({ resolution: 10 })
  delay.enable()
  await setTimeout(1500)
  delay.reset()
  const startRss = process.memoryUsage.rss()
  sampler.begin()
  const start = performance.now()
  try {
    const result = await action()
    const elapsedMs = performance.now() - start
    const peakRss = Math.max(startRss, sampler.end())
    await setTimeout(20)
    assert.ok(result.bytes > 0)
    if (mode === 'rescue') assert.deepEqual(result.warnings, [])
    if (mode === 'save' || mode === 'import') assert.equal(result.revisions, 120)
    console.log(JSON.stringify({ mode, bytes: result.bytes, elapsedMs: Math.round(elapsedMs),
      loopMaxMs: Math.round(delay.max / 1e6), loopP99Ms: Math.round(delay.percentile(99) / 1e6),
      startRssMiB: Math.round(startRss / 1048576), operationPeakMiB: Math.round(peakRss / 1048576),
      extraRssMiB: Math.round((peakRss - startRss) / 1048576), maxRssMiB: Math.round(process.resourceUsage().maxRSS / 1024), viaUrl: Boolean(result.downloadUrl) }))
    if (mode === 'import') {
      const { createChatJournalStore } = await domain('chat-journal-store')
      const store = createChatJournalStore({ dataRoot, backgroundSnapshots: false })
      try {
        const current = await store.read(result.chatId)
        assert.equal(current.timeline.checkpoints.length, 40)
        for (const point of current.timeline.checkpoints) {
          const before = await store.readRevision(result.chatId, point.beforeRevision)
          const after = await store.readRevision(result.chatId, point.afterRevision)
          assert.equal(before.messages.at(-1).turn, point.turn - 1)
          assert.equal(after.messages.at(-1).turn, point.turn)
        }
      } finally { await store.closeAll() }
    }
    if (result.downloadUrl) {
      const { createTransferExportStore } = await domain('transfer-store')
      const store = createTransferExportStore({ root: path.join(dataRoot, 'tmp-exports') })
      const token = new URL(result.downloadUrl, 'http://localhost').searchParams.get('token')
      const downloaded = await store.take(token)
      assert.equal((await stat(downloaded.file)).size, result.bytes)
      if (mode === 'save') await writeFile(saveFile, await readFile(downloaded.file))
      if (mode === 'rpc') {
        const { readTransferBundleFile } = await domain('transfer-bundle')
        const bundle = await readTransferBundleFile(downloaded.file)
        try {
          assert.deepEqual(bundle.issues, [])
          assert.equal(bundle.manifest.totals.items, 2)
        } finally { await bundle.close() }
      }
      await store.remove(token)
    }
  } finally { delay.disable(); await sampler.close(); await host?.dispose() }
}

if (mode === 'seed') await seed()
else await run()
