import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setImmediate as flush } from 'node:timers/promises'

const nativeOptions = { nativeTools: false, assembleStablePrefix: false, contextWindow: 250000 }
const boot = process.env.DSH_BOOT_MODULE
const hostImport = name => import(pathToFileURL(createRequire(boot).resolve(name)))

function encodedText(char, length) {
  const prefix = '"' + char.repeat(length)
  // Materialize each string so V8 cannot share the large backing text.
  return suffix => JSON.parse(prefix + suffix + '"')
}

export async function longSave(root, sample) {
  const { createInitializationNative } = await import('../../tests/fixtures/conversation-initialization-native.mjs')
  const { createChatJournalStore } = await import('../../tavern-plugin/lib/domain/chat-journal-store.js')
  const { createChatPersistence } = await import('../../tavern-plugin/lib/domain/chat-persistence.js')
  const { createStoryTranscriptReader, storyTranscriptMessageFields } = await import('../../tavern-plugin/lib/domain/story-transcript-reader.js')
  const { trimIdleCaches } = await import('../../tavern-plugin/lib/domain/memory-budget.js')
  const { registerModelStreamHooks } = await import('../../tavern-plugin/lib/hooks/model-stream.js')
  const floors = 360
  const chunks = 24000
  const text = encodedText('稿', 24000)
  const reasoning = encodedText('稿', 512)
  const store = createChatJournalStore({ dataRoot: root, newConversations: true })
  const chats = createChatPersistence({ store })
  let revision = (await chats.write({ id: 'chat', sessionId: 's1', mode: 'story',
    messages: Array.from({ length: floors }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user', turn: (index >> 1) + 1,
      text: index % 2 ? text(index) : '继续'
    }))
  }))._storageRevision
  trimIdleCaches()
  const read = createStoryTranscriptReader({
    readSessionMap: async () => ({ s1: 'chat' }), readWindow: chats.readWindow,
    readRecentSummaries: chats.readRecentSummaries, readChat: chats.read,
    messageFields: storyTranscriptMessageFields, limit: 10
  })
  const host = await createInitializationNative(boot, { ...nativeOptions, modelStream: async function* () {
    for (let index = 0; index < chunks; index++) {
      yield { type: 'reasoning-delta', index: 0, text: reasoning(index) }
      if ((index + 1) % 1000 === 0) { sample(); await flush() }
    }
    yield { type: 'block-start', index: 1, blockType: 'text' }
    yield { type: 'block-end', index: 1, block: { type: 'text', text: '固定短正文' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  } })
  registerModelStreamHooks({
    ctx: host.ctx, agentRegistry: host.ctx.agents, sessionStore: host.ctx.sessions,
    backgroundAgentRunner: { owns: () => false, requestContext: () => undefined },
    chatForSession: async () => undefined, chatHeaderForSession: async () => ({ id: 'chat', mode: 'story' }),
    foregroundStrategies: { projectRequest: () => null, completeRequest() {} },
    fullTemplateRuntime: {}, modelRequestLog: { record: () => null, complete() {} }, requestCoordinates: new Map(),
    str: value => typeof value === 'string' ? value : '', worldbookRecallLog: { requested() {} }, openReplyObservers: () => null
  })
  return { rounds: 6, close: () => host.dispose(), async run(index) {
    let seen = 0, finish = false
    const signal = new AbortController().signal
    for await (const event of host.ctx.llm.stream({
      provider: 'initialization-fixture', model: 'text', sessionId: host.input.sessionId,
      messages: [], signal, purpose: 'memory-benchmark'
    })) {
      if (event.type === 'reasoning-delta') seen++
      if (event.type === 'finish') finish = event.reason.kind === 'stop'
    }
    assert.equal(seen, chunks)
    assert.ok(finish)
    const turn = (floors >> 1) + index + 1
    const reply = { role: 'assistant', turn, text: text(turn) }
    const next = await chats.patch('chat', revision, [{
      op: 'splice', path: ['messages'], index: floors + index * 2, deleteCount: 0,
      items: [{ role: 'user', turn, text: '继续' }, reply]
    }], { returnProjection: ['id', '_storageRevision'], source: 'turn.finalize' })
    revision = next._storageRevision
    const view = await read('s1')
    assert.equal(view.messageCount, floors + (index + 1) * 2)
    assert.equal(view.storyTranscript.messages.at(-1).message.text, reply.text)
    sample()
  } }
}

export async function sessionSwitch(_root, sample) {
  const { createInitializationNative } = await import('../../tests/fixtures/conversation-initialization-native.mjs')
  const { createForegroundSessionReaper } = await import('../../tavern-plugin/lib/domain/foreground-session-reaper.js')
  const { appendSessionEvent } = await import('../../tavern-plugin/lib/domain/session-events.js')
  const host = await createInitializationNative(boot, nativeOptions)
  const reaper = createForegroundSessionReaper({ agents: host.ctx.agents, sessions: host.ctx.sessions, sweepIntervalMs: 0 })
  const restore = reaper.install(host.ctx)
  const text = encodedText('游', 24000)
  const active = []
  return { rounds: 6, async close() {
    try { for (const handle of active) await handle.dispose() }
    finally { restore(); await host.dispose() }
  }, async run(index) {
    const id = 'memory-game-' + index
    const provider = 'initialization-fixture', model = 'text'
    const handle = await host.ctx.agents.create({ sessionId: id, agentOptions: { provider, model } })
    active.push(handle)
    const { session } = handle.agent
    for (let turn = 1; turn <= 180; turn++) {
      session.append('user/message', { id: 'input-' + turn, role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }, { surfaceOp: 'append' })
      session.append('turn/start', { turn })
      session.append('step/start', { turn, step: 1 })
      appendSessionEvent(session, 'assistant/message', { turn, step: 1, message: {
        id: 'body-' + turn, role: 'assistant', content: [{ type: 'text', text: text(index + '-' + turn) }],
        source: { kind: 'model', provider, model }
      } }, { surfaceOp: 'append', sourceEventSeqs: [] })
      session.append('step/end', { turn, step: 1 })
      session.append('turn/end', { turn, reason: { kind: 'completed' } })
      if (turn % 60 === 0) { sample(); await flush() }
    }
    // Roll between two live long saves. Release the last one at the end.
    if (active.length === 2 || index === 6) {
      while (active.length > (index === 6 ? 0 : 1)) {
        const old = active.shift()
        const oldId = old.agent.id
        await old.dispose()
        assert.equal(host.ctx.agents.get(oldId), undefined)
      }
    }
  } }
}

export async function disconnect(_root, sample, control) {
  const { createSessionSignalTransport } = await import('../../tavern-plugin/lib/domain/session-signal-transport.js')
  const { createCoordinationEventPublisher } = await import('../../tavern-plugin/lib/domain/coordination-event-publisher.js')
  const { createCandidateTasks } = await import('../../tavern-plugin/lib/domain/candidate-tasks.js')
  const candidateBytes = 256 * 1024
  const transport = createSessionSignalTransport()
  let failure
  const candidates = createCandidateTasks({
    chats: { read() { throw new Error('Unexpected chat reread') }, write() { throw new Error('Unexpected chat write') }, readState() { throw new Error('Unexpected state reread') }, patch() { throw new Error('Unexpected chat patch') }, async stateForSession(id) {
      const text = Buffer.alloc(candidateBytes, 65 + Number(id.slice(1)) % 26).toString('latin1')
      return { id, cardPath: 'fixture', _storageRevision: 1, candidates: {
        requestId: 'req', operationId: 'op', messageId: 'm', options: [{ text }]
      } }
    } },
    generator: {}, backgroundTasks: { activity: () => ({ operationId: '', phase: 'idle' }) },
    sessions: { runtimeGeneration: 1, isLive: () => false, projectionRevision: async () => 0 }
  })
  const publisher = createCoordinationEventPublisher({
    readVersion: async () => 1,
    load: id => candidates.sync(id, { kind: 'candidate' }),
    publishSignal: transport.publish,
    onUnwatch: id => { if (!control) transport.releaseSnapshot?.(id, 'tavern-state') },
    onError: error => { failure = error }
  })
  async function visit(id) {
    const controller = new AbortController()
    const iterator = transport.follow(controller.signal, [id])
    let stop
    try {
      const initial = await iterator.next()
      stop = publisher.watch(id)
      let signal = initial.value?.signals?.find(row => row.kind === 'tavern-state')
      if (!signal) {
        const timeout = setTimeout(() => controller.abort(), 5000)
        try { signal = (await iterator.next()).value?.signal } finally { clearTimeout(timeout) }
      }
      if (failure) throw failure
      assert.equal(signal?.sessionId, id)
      assert.equal(signal.snapshot?.task?.result?.candidates?.options?.[0]?.text?.length, candidateBytes)
      sample()
    } finally {
      stop?.()
      controller.abort()
      await iterator.return()
    }
  }
  return { rounds: 5, close() {}, async run(index) {
    for (let offset = 0; offset < 16; offset++) await visit('s' + (index * 16 + offset))
    await visit('s0')
  } }
}

async function attachmentStore(root) {
  const { Context } = await hostImport('@deepseek-ai/cordis')
  const { LocalAttachmentStore } = await hostImport('@deepseek-ai/dsh-attachment-local')
  return new LocalAttachmentStore(new Context(), { dshHome: root })
}

export async function attachmentSearch(root, sample) {
  const { registerAttachmentTools } = await import('../../tavern-plugin/lib/tools/attachments.js')
  const local = await attachmentStore(root)
  const { defineTool } = await hostImport('@deepseek-ai/dsh-tools')
  const fragment = Buffer.from('INTRO marker\n' + '旅途附件静态样本。'.repeat(7000))
  const ref = await local.saveFileStream({ name: 'memory-bench.txt', data: (async function* () {
    for (let index = 0; index < 184; index++) yield fragment
  })() })
  assert.ok(ref.bytes > 30 * 1024 ** 2)
  const chat = { mode: 'story', sessionId: 's', messages: [{ role: 'user', inputAttachments: [{ type: 'file', attachment: ref }] }] }
  let tool, abort, readers = 0
  registerAttachmentTools({ tools: { register(value) { tool = value } }, defineTool,
    chatForSession: async () => chat, sessionFor: () => undefined,
    attachments: () => ({
      fileHostPath: local.fileHostPath.bind(local),
      async *readFileStream(attachment, signal) {
        readers++
        let count = 0
        try {
          for await (const bytes of local.readFileStream(attachment, signal)) {
            yield bytes
            if (abort && ++count === 64) abort.abort(new Error('benchmark cancellation'))
          }
        } finally { readers--; sample() }
      }
    })
  })
  const search = () => tool.execute({ action: 'search', name: ref.name, query: 'INTRO marker', maxResults: 3 },
    { signal: abort?.signal, agent: { session: { id: 's', events: [] } } })
  return { rounds: 4, close() {}, async run() {
    const results = await Promise.all(Array.from({ length: 4 }, search))
    for (const result of results) assert.match(result.content, /INTRO marker/)
    sample()
    abort = new AbortController()
    const canceled = await Promise.allSettled(Array.from({ length: 4 }, search))
    assert.ok(canceled.every(item => item.status === 'rejected' && item.reason.message === 'benchmark cancellation'))
    assert.equal(readers, 0)
    abort = undefined
  } }
}

export async function makeImages() {
  // Four deterministic, noisy 1152px RGB PNGs. No image fixture downloads.
  const { default: sharp } = await import('sharp')
  return Promise.all(Array.from({ length: 4 }, (_, index) => {
    const width = 1152, height = 1152, channels = 3
    const pixels = Buffer.allocUnsafe(width * height * channels)
    let seed = index + 1
    for (let offset = 0; offset < pixels.length; offset++) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      pixels[offset] = seed >>> 24
    }
    return sharp(pixels, { raw: { width, height, channels } }).png({ compressionLevel: 1 }).toBuffer()
  }))
}

export async function images(root, sample) {
  const local = await attachmentStore(join(root, 'images'))
  const pngs = await makeImages()
  return { rounds: 4, close() {}, async run() {
    const refs = await Promise.all(pngs.map(data => local.saveImage({ data, mediaType: 'image/png' })))
    const previews = await Promise.all(refs.map(ref => local.readImage(ref)))
    assert.ok(previews.every(value => (value?.data?.byteLength ?? value?.byteLength) > 0))
    sample()
    const encoded = await Promise.all(refs.map(async ref => {
      const image = await local.readImageRequest(ref, { width: 2048, height: 2048, maxBytes: 4194304 })
      return Buffer.from(image.data).toString('base64')
    }))
    assert.ok(encoded.every(text => text.length > 1024))
    sample()
  } }
}
