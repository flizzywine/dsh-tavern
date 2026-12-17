import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Readable, Writable } from 'node:stream'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

import { helperClient, helperHostHarness } from './fixtures/helper-host-harness.mjs'
import { createStCompatGateway } from '../tavern-plugin/lib/st-compat/http-gateway.js'
import { cardContentDigest } from '../tavern-plugin/lib/domain/play-card-snapshots.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createTemplateHandlers } from '../tavern-plugin/lib/rpc/template.js'
import {
  installStVirtualDomHost,
  notifyStVirtualDomNewChat,
  syncStVirtualDomState,
  uninstallStVirtualDomHost,
} from '../tavern-plugin/src/client/st-compat/virtual-dom-host.js'
import { resolveRuntimePresetMacros } from '../tavern-plugin/lib/domain/runtime-presets.js'
import { compileSillyTavernRequest } from '../tavern-plugin/lib/domain/sillytavern-compatibility.js'
import { resolveRuntimeMacroText } from '../tavern-plugin/lib/domain/runtime-content-projection.js'

const plain = value => JSON.parse(JSON.stringify(value))

function createMockResponse() {
  const chunks = []
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      cb()
    },
  })
  res.statusCode = 0
  res.headers = {}
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status
    for (const [k, v] of Object.entries(headers)) {
      res.headers[k.toLowerCase()] = v
    }
  }
  res.getText = () => Buffer.concat(chunks).toString('utf8')
  res.getJson = () => JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return res
}

function createGatewayFetch(gateway, defaultHeaders = {}) {
  return async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input?.url || String(input))
    const method = (init.method || 'GET').toUpperCase()
    const headers = { ...defaultHeaders }
    const rawHeaders = init.headers || {}
    if (typeof rawHeaders.forEach === 'function') {
      rawHeaders.forEach((v, k) => { headers[k.toLowerCase()] = v })
    } else {
      for (const [k, v] of Object.entries(rawHeaders)) {
        headers[k.toLowerCase()] = v
      }
    }
    let bodyBuf = Buffer.alloc(0)
    if (init.body !== undefined && init.body !== null) {
      bodyBuf = Buffer.isBuffer(init.body) ? init.body : Buffer.from(String(init.body), 'utf8')
    }
    const req = Readable.from(bodyBuf.length ? [bodyBuf] : [])
    req.method = method
    req.url = url.startsWith('http') ? new URL(url).pathname + new URL(url).search : url
    req.headers = headers
    const res = createMockResponse()
    const handled = await gateway.handleRequest(req, res)
    if (!handled) {
      return {
        ok: false,
        status: 404,
        text: async () => 'Not Found',
        json: async () => ({ error: 'Not Found' }),
        clone() { return this },
      }
    }
    const text = res.getText()
    const makeResp = () => ({
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      headers: res.headers,
      text: async () => text,
      json: async () => JSON.parse(text),
      clone: () => makeResp(),
    })
    return makeResp()
  }
}

function createIntegratedBackendFixture(dataRoot) {
  const initialCard = {
    spec: 'chara_card_v3',
    spec_version: '3.0',
    data: {
      name: '顾绒绒',
      description: '初始描述',
      personality: '温柔',
      scenario: '旧书店',
      first_mes: '欢迎光临。',
      alternate_greetings: ['开场A'],
      tags: ['治愈'],
      extensions: {
        world: 'BookstoreLore',
        dsh_tavern: { assetBindings: { boundPackIds: ['pack-keep'] }, customFlag: true },
        regex_scripts: [{ id: 'rx-1', scriptName: 'InitialRegex', findRegex: 'foo', replaceString: 'bar' }],
      },
      character_book: {
        name: 'BookstoreLore',
        entries: [{ id: 0, keys: ['书店'], content: '初始设定', enabled: true, insertion_order: 100 }],
      },
    },
  }

  const initialSnap = structuredClone(initialCard.data)
  const cards = new Map([
    ['cards/gu-rongrong.json', { meta: { id: 'card-gu' }, raw: structuredClone(initialCard) }],
  ])
  const chats = new Map([
    ['session-int-1', {
      id: 'chat-int-1',
      sessionId: 'session-int-1',
      title: '书店日常',
      cardPath: 'cards/gu-rongrong.json',
      cardName: '顾绒绒',
      playerName: '旅人',
      _storageRevision: 1,
      cardDefinitionSnapshot: initialSnap,
      cardContentDigest: cardContentDigest(initialSnap),
      messages: [
        { message_id: 0, role: 'assistant', name: '顾绒绒', message: '欢迎光临。' },
      ],
    }],
  ])

  const updateCard = async (cardPath, patch, _rev, rawOperations) => {
    const entry = cards.get(cardPath)
    if (!entry) throw new Error('Card not found')
    const raw = structuredClone(entry.raw)
    if (!raw.data) raw.data = {}
    if (patch && typeof patch === 'object') {
      Object.assign(raw.data, structuredClone(patch))
    }
    if (Array.isArray(rawOperations)) {
      for (const op of rawOperations) {
        if (op.path.startsWith('/data/')) {
          const key = op.path.slice('/data/'.length)
          if (op.op === 'delete') delete raw.data[key]
          else raw.data[key] = structuredClone(op.value)
        }
      }
    }
    entry.raw = raw
    return { changed: true, card: { path: cardPath, name: raw.data.name } }
  }

  const patchChat = async (chatId, expectedRev, changes) => {
    for (const chat of chats.values()) {
      if (chat.id !== chatId) continue
      assert.equal(chat._storageRevision, expectedRev, 'expected revision match')
      for (const c of changes) {
        if (c.op === 'set' && c.path.length === 1) {
          chat[c.path[0]] = structuredClone(c.value)
        }
      }
      chat._storageRevision += 1
      return { id: chat.id, _storageRevision: chat._storageRevision }
    }
    return null
  }

  const gateway = createStCompatGateway({
    dataRoot,
    listCards: async () => Array.from(cards.entries()).map(([p, item]) => ({
      path: p,
      name: item.raw.data.name,
      createdAt: 1000,
      updatedAt: 2000,
    })),
    readCardWorkspace: async cardPath => cards.get(cardPath) || null,
    presentCardText: async cardPath => (cards.has(cardPath) ? { document: structuredClone(cards.get(cardPath).raw) } : null),
    updateCard,
    chatForSession: async sid => chats.get(sid) || null,
    patchChat,
    listSessions: async () => Array.from(chats.values()).map(c => ({
      id: c.id,
      sessionId: c.sessionId,
      cardPath: c.cardPath,
    })),
    withCardLock: async (_cardPath, fn) => await fn(),
  })

  return { gateway, cards, chats }
}

test('闭环 1 & 2：saveCharacter / saveCharacterDebounced -> /api/characters/merge-attributes 写盘同步快照 -> getTavernHelperContext/getOneCharacter 回读 -> Virtual DOM 镜像同步', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-st-int-1-'))
  try {
    const { gateway, cards, chats } = createIntegratedBackendFixture(dataRoot)
    const dom = new JSDOM('<!doctype html><html><head></head><body><div data-conversation-scroll></div></body></html>', {
      url: 'http://localhost/',
    })
    const hostWin = dom.window
    const hostDoc = dom.window.document

    const vdomHandle = installStVirtualDomHost({ window: hostWin, document: hostDoc, ownerId: 'int-test' })
    const vdomBridge = Object.freeze({
      install: installStVirtualDomHost,
      sync: syncStVirtualDomState,
      uninstall: uninstallStVirtualDomHost,
    })
    hostWin.__dshStVirtualDomBridge = vdomBridge

    // Wire backend adapter & RPC template handler for getTavernHelperContext read-after-write
    const adapter = createTavernScriptHostAdapter({
      resolveChat: async sid => chats.get(sid),
      writeChat: async () => {},
      readCard: async chat => {
        const cardPath = typeof chat === 'string' ? chat : chat?.cardPath
        const raw = cards.get(cardPath)?.raw
        if (!raw) return null
        return {
          ...structuredClone(raw.data || {}),
          path: cardPath,
          avatar: `${raw.data?.name || 'character'}.png`,
          data: structuredClone(raw.data || {}),
        }
      },
      worldBooks: { bound: async () => ({ name: 'BookstoreLore', entries: [] }) },
      scriptDispatch: { dispatch: async () => ({ handled: true }) },
      presetRegexScripts: async () => [],
    })
    const templateHandlers = createTemplateHandlers({
      tavernScriptHostAdapter: adapter,
      chatHeaderForSession: async sid => chats.get(sid),
      readCardExtensions: async cardPath => ({
        characterRegexScripts: cards.get(cardPath)?.raw?.data?.extensions?.regex_scripts || [],
      }),
      str: v => String(v ?? ''),
    })

    // Verify client http-interceptor attaches X-DSH-Tavern-Session-Id & fires onCardMutated
    const interceptorSrc = await readFile(
      new URL('../tavern-plugin/src/client/st-compat/http-interceptor.js', import.meta.url),
      'utf8',
    )
    const mutatedEvents = []
    hostWin.__dshTavernSelectedSessionId = 'session-int-1'
    hostWin.fetch = createGatewayFetch(gateway)
    vm.runInNewContext(`${interceptorSrc}\ninstallStCompatHttpInterceptor({ window: w, onCardMutated });`, {
      w: hostWin,
      onCardMutated: (sid, pathname) => mutatedEvents.push({ sid, pathname }),
    })

    let latestContext = {
      sessionId: 'session-int-1',
      chatId: 'chat-int-1',
      playerName: '旅人',
      characterName: '顾绒绒',
      character: {
        name: '顾绒绒',
        path: 'cards/gu-rongrong.json',
        avatar: '顾绒绒.png',
        description: '初始描述',
        alternate_greetings: ['开场A'],
        data: structuredClone(cards.get('cards/gu-rongrong.json').raw.data),
      },
      messages: [{ message_id: 0, role: 'assistant', message: '欢迎光临。' }],
    }

    let run
    run = helperHostHarness(latestContext, {
      fetch: hostWin.fetch,
      onCall(msg) {
        if (msg.type === 'dsh-tavern-helper-call' && msg.method === 'getTavernHelperContext') {
          templateHandlers.getTavernHelperContext({ sessionId: 'session-int-1' }).then(fresh => {
            const freshChar = fresh.context.character
            latestContext = { ...latestContext, character: freshChar }
            run.receive({ type: 'dsh-tavern-helper-context', context: latestContext })
            syncStVirtualDomState({ character: freshChar }, { window: hostWin, document: hostDoc })
            run.reply(msg, fresh)
          })
        }
      },
    })
    run.window.parent.document = hostDoc
    run.window.parent.__dshStVirtualDomBridge = vdomBridge

    const ctx = run.window.SillyTavern.getContext()
    // Verify getRequestHeaders includes X-DSH-Tavern-Session-Id for iframe -> Module 1 routing
    const headers = ctx.getRequestHeaders()
    assert.equal(headers['X-DSH-Tavern-Session-Id'], 'session-int-1')

    // Step A: Mutate character in-place via Module 2 and call saveCharacter()
    const char0 = ctx.characters[0]
    char0.data.description = '更新后的书店老板娘'
    char0.data.alternate_greetings.push('雨天开场B')
    const saved = await ctx.saveCharacter()
    assert.equal(saved, true)

    // Verify Module 1 persisted to disk, protected dsh_tavern, and synced chat cardSnapshot
    const persisted = cards.get('cards/gu-rongrong.json').raw
    assert.equal(persisted.data.description, '更新后的书店老板娘')
    assert.deepEqual(persisted.data.alternate_greetings, ['开场A', '雨天开场B'])
    assert.deepEqual(persisted.data.extensions.dsh_tavern, {
      assetBindings: { boundPackIds: ['pack-keep'] },
      customFlag: true,
    })
    assert.equal(chats.get('session-int-1').cardDefinitionSnapshot.description, '更新后的书店老板娘')
    assert.equal(mutatedEvents.length, 1)
    assert.equal(mutatedEvents[0].pathname, '/api/characters/merge-attributes')

    // Verify Module 3 Virtual DOM mirror updated immediately after saveCharacter()
    assert.ok(hostDoc.getElementById('form_create'))
    assert.equal(hostDoc.getElementById('avatar_url_pole').value, '顾绒绒.png')
    const mirroredAfterSave = JSON.parse(hostDoc.getElementById('character_json_data').value)
    assert.equal(mirroredAfterSave.description, '更新后的书店老板娘')

    // Step B: Debounced saveCharacterDebounced() coalesces rapid mutations
    ctx.characters[0].data.personality = '冷静而温柔'
    const [r1, r2] = await Promise.all([ctx.saveCharacterDebounced(), ctx.saveCharacterDebounced()])
    assert.equal(r1, true)
    assert.equal(r2, true)
    assert.equal(cards.get('cards/gu-rongrong.json').raw.data.personality, '冷静而温柔')
    assert.equal(chats.get('session-int-1').cardDefinitionSnapshot.personality, '冷静而温柔')

    // Step C: Module 2 getOneCharacter() triggers getTavernHelperContext read-after-write & updates Virtual DOM
    const reloaded = await ctx.getOneCharacter('顾绒绒.png')
    assert.ok(reloaded)
    assert.equal(reloaded.data.description, '更新后的书店老板娘')
    assert.equal(reloaded.data.personality, '冷静而温柔')
    const mirroredAfterReload = JSON.parse(hostDoc.getElementById('character_json_data').value)
    assert.equal(mirroredAfterReload.personality, '冷静而温柔')

    vdomHandle.uninstall()
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

test('闭环 3：Module 3 #mes_stop.click() 与 Module 2 stopGeneration() 双向一致且无死循环', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div data-conversation-scroll></div></body></html>', {
    url: 'http://localhost/',
  })
  const hostWin = dom.window
  const hostDoc = dom.window.document

  const events = []
  const vdomHandle = installStVirtualDomHost({
    window: hostWin,
    document: hostDoc,
    ownerId: 'stop-sync-test',
  })

  let run
  run = helperHostHarness({
    sessionId: 'session-stop-1',
    chatId: 'chat-stop-1',
    character: { name: '顾绒绒', path: 'cards/gu.json', avatar: 'gu.png' },
    messages: [],
  }, {
    onCall(msg) {
      if (msg.type === 'dsh-tavern-helper-call') {
        events.push(`helper:${msg.method}`)
        if (msg.method === 'stopAllTavernHelperGeneration') {
          queueMicrotask(() => run.reply(msg, { stopped: true, generationIds: ['g1'] }))
        }
      }
    },
  })
  run.window.parent.document = hostDoc
  hostWin.SillyTavern = run.window.SillyTavern

  // Case 1: Host has onStopGeneration (foreground turn running) -> stopGeneration() stops helper AND clicks #mes_stop
  syncStVirtualDomState({
    generating: true,
    onStopGeneration: () => {
      events.push('host:interruptTurn')
    },
  }, { window: hostWin, document: hostDoc })

  const stopBtn = hostDoc.getElementById('mes_stop')
  assert.equal(stopBtn.hidden, false)
  assert.notEqual(stopBtn.style.display, 'none')
  assert.ok(stopBtn.offsetParent)

  const stopped = await run.window.SillyTavern.getContext().stopGeneration()
  assert.equal(stopped, true)
  assert.ok(events.includes('helper:stopAllTavernHelperGeneration'))
  assert.ok(events.includes('host:interruptTurn'))

  // Case 2: Clicking #mes_stop directly triggers onStopGeneration
  events.length = 0
  stopBtn.click()
  assert.deepEqual(events, ['host:interruptTurn'])

  // Case 3: When no host onStopGeneration is bound, #mes_stop.click() falls back to SillyTavern.getContext().stopGeneration()
  events.length = 0
  syncStVirtualDomState({ generating: true, onStopGeneration: null }, { window: hostWin, document: hostDoc })
  stopBtn.click()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(events, ['helper:stopAllTavernHelperGeneration'])

  vdomHandle.uninstall()
})

test('闭环 4：registerMacro / SlashCommandParser / 内置命令 (/echo, /setvar, /genraw) / /script.js ESM shim 与 Module 1/3 协同', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-st-int-4-'))
  try {
    const { gateway } = createIntegratedBackendFixture(dataRoot)
    const dom = new JSDOM('<!doctype html><html><head></head><body><div data-conversation-scroll></div></body></html>', {
      url: 'http://localhost/',
    })
    const hostWin = dom.window
    const hostDoc = dom.window.document
    const vdomHandle = installStVirtualDomHost({ window: hostWin, document: hostDoc, ownerId: 'macro-slash-esm' })

    const genRawCalls = []
    const toastrInfo = []
    let run
    run = helperHostHarness({
      sessionId: 'session-int-1',
      chatId: 'chat-int-1',
      playerName: '旅人',
      characterName: '顾绒绒',
      character: { name: '顾绒绒', path: 'cards/gu-rongrong.json', avatar: '顾绒绒.png', description: '书店老板娘' },
      messages: [{ message_id: 0, role: 'assistant', message: '你好' }],
    }, {
      fetch: createGatewayFetch(gateway, { 'x-dsh-tavern-session-id': 'session-int-1' }),
      onCall(msg) {
        if (msg.type === 'dsh-tavern-helper-call') {
          if (msg.method === 'generateTavernHelperRaw') {
            genRawCalls.push(msg.args)
            queueMicrotask(() => run.reply(msg, { text: '模型生成的书店回响' }))
          } else if (msg.method === 'updateTavernHelperVariables') {
            queueMicrotask(() => run.reply(msg, { updated: true }))
          }
        }
      },
    })

    const w = run.window
    w.toastr = { info: msg => toastrInfo.push(msg), success: () => {}, warning: () => {}, error: () => {} }
    const ctx = w.SillyTavern.getContext()

    // 1. registerMacro integrates with substituteParams & slash commands
    ctx.registerMacro('shop_mood', () => '晴朗微风')
    assert.equal(ctx.substituteParams('今日书店：{{shop_mood}}'), '今日书店：晴朗微风')

    // 2. Built-in /setvar, /getvar, /echo, /genraw & custom SlashCommandParser command
    await w.triggerSlash('/setvar key=weather 晴朗微风')
    const varVal = await w.triggerSlash('/getvar weather')
    assert.equal(varVal, '晴朗微风')

    const echoVal = await w.triggerSlash('/echo 书店状态:{{shop_mood}}')
    assert.equal(echoVal, '书店状态:晴朗微风')
    assert.ok(toastrInfo.some(m => m.includes('书店状态:晴朗微风')))

    const genRes = await w.triggerSlash('/genraw 描写一下书店午后')
    assert.equal(genRes, '模型生成的书店回响')
    assert.equal(genRawCalls.length, 1)

    ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({
      name: 'sync_card_tag',
      callback: async (_args, value) => {
        const res = await w.fetch('/api/characters/merge-attributes', {
          method: 'POST',
          headers: ctx.getRequestHeaders(),
          body: JSON.stringify({ avatar: '顾绒绒.png', tags: ['治愈', String(value || '').trim()] }),
        })
        const json = await res.json()
        syncStVirtualDomState({ character: json.card }, { window: hostWin, document: hostDoc })
        return json.card.tags.join(',')
      },
    }))
    const slashResult = await ctx.executeSlashCommandsWithOptions('/sync_card_tag 暖阳')
    assert.equal(slashResult.isError, false, slashResult.errorMessage || '')
    assert.equal(slashResult.pipe, '治愈,暖阳')
    assert.deepEqual(plain(JSON.parse(hostDoc.getElementById('character_json_data').value).tags), ['治愈', '暖阳'])

    // 3. /script.js ESM shim rewrites imports to live virtual exports and reaches Module 1 & Module 3
    const shimSource = await readFile(
      new URL('../tavern-plugin/src/client/st-compat/esm-shim.js', import.meta.url),
      'utf8',
    )
    vm.runInContext(shimSource, w)
    w.installStEsmShim(w)
    const rewrittenDynamic = w.rewriteStEsmImports(
      `const { getRequestHeaders, substituteParams, saveCharacterDebounced } = await import('/script.js');`,
      w,
    )
    assert.match(rewrittenDynamic, /__DSH_ST_ESM_SHIM__\("\/script\.js"\)/)
    const scriptExports = w.__DSH_ST_ESM_SHIM__('/script.js')
    assert.equal(scriptExports.getRequestHeaders()['X-DSH-Tavern-Session-Id'], 'session-int-1')
    assert.equal(scriptExports.substituteParams('{{shop_mood}}'), '晴朗微风')
    assert.equal(typeof scriptExports.saveCharacterDebounced, 'function')

    vdomHandle.uninstall()
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

test('闭环 5：createWorldbook / createWorldbookEntries / rebindChatWorldbook 桥接至宿主原生世界书库与当前会话绑定链路', async () => {
  const importedBooks = new Map()
  let currentBindings = [{ kind: 'card', cardPath: 'cards/qianling.json' }]
  const chat = {
    id: 'chat-wb-1',
    sessionId: 'session-wb-1',
    cardPath: 'cards/qianling.json',
    cardName: '潜令V1.7',
    mode: 'story',
    messages: [],
    _storageRevision: 1,
    chatWorldbook: null,
  }
  const card = {
    name: '潜令V1.7',
    path: 'cards/qianling.json',
    character_book: { name: '潜令主书', entries: [{ id: 0, keys: ['主线'], content: '主书条目', enabled: true }] },
  }

  const worldBooks = {
    catalog: async () => ({
      standalone: Array.from(importedBooks.values()).map(b => ({
        kind: 'standalone',
        path: b.path,
        name: b.name,
        displayName: b.name,
        source: { kind: 'standalone', path: b.path },
      })),
      embedded: [{ kind: 'card', cardPath: 'cards/qianling.json', name: '潜令主书', displayName: '潜令主书' }],
      diagnostics: [],
    }),
    import: async payload => {
      const parsed = JSON.parse(payload.text)
      const name = String(parsed.name || payload.name.replace(/\.json$/i, ''))
      const bookPath = `worldbooks/${name}.json`
      importedBooks.set(bookPath, { path: bookPath, name, document: parsed })
      return { kind: 'standalone', path: bookPath, name, entryCount: Object.keys(parsed.entries || {}).length }
    },
    replaceNative: async (locator, doc) => {
      const bookPath = locator.path
      const prev = importedBooks.get(bookPath)
      assert.ok(prev, 'expected existing standalone worldbook')
      importedBooks.set(bookPath, { ...prev, document: structuredClone(doc) })
      return { ok: true }
    },
    binding: async () => ({
      kind: 'multiple',
      books: currentBindings.map(source => ({ available: true, source })),
    }),
    setBindings: async (_cardPath, locators) => {
      currentBindings = structuredClone(locators)
    },
    bound: async () => ({
      view: {
        displayName: '潜令主书',
        entries: Array.from(importedBooks.values()).flatMap(b => Object.values(b.document.entries || {})),
      },
    }),
  }

  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => chat,
    writeChat: async next => { Object.assign(chat, next) },
    readCard: async () => card,
    hasScripts: async () => true,
    worldBooks,
    scriptDispatch: { dispatch: async () => ({ handled: true }) },
    presetRegexScripts: async () => [],
  })
  const handlers = createTemplateHandlers({
    tavernScriptHostAdapter: adapter,
    chatHeaderForSession: async () => chat,
    str: v => String(v ?? ''),
  })

  let run
  run = helperHostHarness({
    sessionId: 'session-wb-1',
    chatId: 'chat-wb-1',
    characterName: '潜令V1.7',
    hostWorldbookBridge: true,
    worldbook: { name: '潜令主书', entries: [] },
    messages: [],
  }, {
    onCall(msg) {
      if (msg.type !== 'dsh-tavern-helper-call') return
      if (msg.method === 'createTavernHelperWorldbook') {
        handlers.createTavernHelperWorldbook({ sessionId: 'session-wb-1', ...msg.args })
          .then(res => run.reply(msg, res), err => run.reply(msg, err.message, false))
      } else if (msg.method === 'rebindTavernHelperWorldbooks') {
        handlers.rebindTavernHelperWorldbooks({ sessionId: 'session-wb-1', ...msg.args })
          .then(res => run.reply(msg, res), err => run.reply(msg, err.message, false))
      }
    },
  })

  const w = run.window
  // 1. createWorldbook creates a real standalone worldbook in DSH worldBooks
  const created = await w.createWorldbook('潜令聊天记忆', [
    { name: '设定1', content: '群聊初始背景', strategy: { type: 'constant', keys: ['群聊'] } },
  ])
  assert.equal(created, true)
  assert.equal(await w.createWorldbook('潜令聊天记忆'), false)
  assert.ok(importedBooks.has('worldbooks/潜令聊天记忆.json'))
  assert.equal(Object.values(importedBooks.get('worldbooks/潜令聊天记忆.json').document.entries)[0].content, '群聊初始背景')

  // 2. createWorldbookEntries updates the persisted standalone worldbook on disk
  await w.createWorldbookEntries('潜令聊天记忆', [
    { name: '设定2', content: '新增角色关系', strategy: { type: 'selective', keys: ['关系'] } },
  ])
  const entriesOnDisk = Object.values(importedBooks.get('worldbooks/潜令聊天记忆.json').document.entries)
  assert.equal(entriesOnDisk.length, 2)
  assert.equal(entriesOnDisk[1].content, '新增角色关系')

  // 3. rebindChatWorldbook binds the standalone book into the card's native worldbook bindings & persists chat.chatWorldbook
  await w.rebindChatWorldbook('current', '潜令聊天记忆')
  assert.equal(w.getChatWorldbookName('current'), '潜令聊天记忆')
  assert.equal(chat.chatWorldbook, '潜令聊天记忆')
  assert.deepEqual(currentBindings, [
    { kind: 'card', cardPath: 'cards/qianling.json' },
    { kind: 'standalone', path: 'worldbooks/潜令聊天记忆.json' },
  ])

  // 4. Unbinding chat worldbook removes only the chat book while preserving the card's embedded book
  await w.rebindChatWorldbook('current', null)
  assert.equal(w.getChatWorldbookName('current'), null)
  assert.equal(chat.chatWorldbook, null)
  assert.deepEqual(currentBindings, [{ kind: 'card', cardPath: 'cards/qianling.json' }])
})

test('闭环 6：GET /scripts/extensions/third-party/:extName/manifest.json 虚拟版本探测桩（内置扩展 + 未知扩展默认响应）', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-st-int-6-'))
  try {
    const { gateway } = createIntegratedBackendFixture(dataRoot)
    const gwFetch = createGatewayFetch(gateway)

    const cases = [
      { path: '/scripts/extensions/third-party/JS-Slash-Runner/manifest.json', expectedVersion: '4.14.0' },
      { path: '/scripts/extensions/third-party/TavernHelper/manifest.json', expectedVersion: '4.14.0' },
      { path: '/scripts/extensions/third-party/Prompt-Template/manifest.json', expectedVersion: '2.0.0' },
      { path: '/scripts/extensions/third-party/SillyTavern-Expression-Images/manifest.json', expectedVersion: '1.0.0' },
      { path: '/scripts/extensions/third-party/Some-Custom-Card-Ext/manifest.json', expectedVersion: '1.0.0' },
    ]
    for (const c of cases) {
      const res = await gwFetch(c.path, { method: 'GET' })
      assert.equal(res.status, 200, `expected 200 for ${c.path}`)
      const json = await res.json()
      assert.equal(typeof json.display_name, 'string')
      assert.ok(json.display_name.length > 0)
      assert.equal(json.version, c.expectedVersion)
      assert.equal(json.author, 'DSH Tavern')
    }
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

test('回归 1：createWorldbook 落盘宿主库后 rebindCharWorldbooks 不再误判 usesLocalOnly，真正绑定到宿主原生链路', async () => {
  const importedBooks = new Map()
  let currentBindings = [{ kind: 'card', cardPath: 'cards/xinghai.json' }]
  const chat = {
    id: 'chat-wb-rebind',
    sessionId: 'session-wb-rebind',
    cardPath: 'cards/xinghai.json',
    cardName: '星海',
    cardDefinitionSnapshot: { name: '星海', character_book: { name: '星海主书', entries: [] } },
    messages: [],
  }
  const worldBooks = {
    async catalog() {
      return {
        standalone: Array.from(importedBooks.values()).map(b => ({
          kind: 'standalone',
          path: b.path,
          name: b.name,
          displayName: b.name,
          source: { kind: 'standalone', path: b.path },
        })),
        embedded: [{ kind: 'card', cardPath: 'cards/xinghai.json', name: '星海主书', displayName: '星海主书' }],
        diagnostics: [],
      }
    },
    async import(payload) {
      const parsed = JSON.parse(payload.text)
      const name = String(parsed.name || payload.name.replace(/\.json$/i, ''))
      const p = `worldbooks/${name}.json`
      importedBooks.set(p, { path: p, name, document: parsed })
      return { kind: 'standalone', path: p, name, entryCount: Object.keys(parsed.entries || {}).length }
    },
    async binding() {
      return {
        kind: 'multiple',
        books: currentBindings.map(source => ({ available: true, source })),
      }
    },
    async setBindings(_cardPath, next) {
      currentBindings = structuredClone(next)
      return currentBindings
    },
    async bound() {
      return {
        view: {
          displayName: '星海主书',
          entries: Array.from(importedBooks.values()).flatMap(b => Object.values(b.document.entries || {})),
        },
      }
    },
  }
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => chat,
    writeChat: async next => { Object.assign(chat, next) },
    readCard: async () => ({ name: '星海', path: 'cards/xinghai.json', character_book: { name: '星海主书', entries: [] } }),
    hasScripts: async () => true,
    worldBooks,
    scriptDispatch: { dispatch: async () => ({ handled: true }) },
    presetRegexScripts: async () => [],
  })
  const handlers = createTemplateHandlers({ tavernScriptHostAdapter: adapter, str: v => String(v ?? '') })
  const rebindCalls = []

  let run
  run = helperHostHarness({
    sessionId: 'session-wb-rebind',
    chatId: 'chat-wb-rebind',
    characterName: '星海',
    hostWorldbookBridge: true,
    worldbook: { name: '星海主书', entries: [] },
    messages: [],
  }, {
    onCall(msg) {
      if (msg.type !== 'dsh-tavern-helper-call') return
      if (msg.method === 'createTavernHelperWorldbook') {
        handlers.createTavernHelperWorldbook({ sessionId: 'session-wb-rebind', ...msg.args })
          .then(res => run.reply(msg, res), err => run.reply(msg, err.message, false))
      } else if (msg.method === 'rebindTavernHelperWorldbooks') {
        rebindCalls.push(msg.args)
        handlers.rebindTavernHelperWorldbooks({ sessionId: 'session-wb-rebind', ...msg.args })
          .then(res => run.reply(msg, res), err => run.reply(msg, err.message, false))
      }
    },
  })

  const w = run.window
  const created = await w.createWorldbook('星海动态设定', [
    { name: '设定A', content: '星海扩展内容', strategy: { type: 'constant', keys: ['星海'] } },
  ])
  assert.equal(created, true)
  assert.ok(importedBooks.has('worldbooks/星海动态设定.json'))

  await w.rebindCharWorldbooks('current', { primary: '星海主书', additional: ['星海动态设定'] })
  assert.equal(rebindCalls.length, 1, 'rebindTavernHelperWorldbooks must be called for host-synced worldbook')
  assert.deepEqual(currentBindings, [
    { kind: 'card', cardPath: 'cards/xinghai.json' },
    'worldbooks/星海动态设定.json',
  ])
})

test('回归 2：/newchat 与 #option_start_new_chat 双向打通且不触发递归死循环', async () => {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div data-conversation-scroll></div></body></html>', {
    url: 'http://localhost/',
  })
  const hostWin = dom.window
  const hostDoc = dom.window.document

  // 1. Host slash executor handles /newchat via dsh-tavern-new-game
  const newGameEvents = []
  hostWin.addEventListener('dsh-tavern-new-game', event => {
    event.detail.handled = true
    newGameEvents.push(event.detail.sessionId)
    event.detail.respond(true)
  })
  const executeSlash = helperClient.createTavernFrameSlashExecutor({ sessions: { scope: () => null, binding: () => null }, get: () => null }, hostWin)
  const slashResult = await executeSlash('/newchat', 'session-newchat-1')
  assert.equal(slashResult, 'started')
  assert.deepEqual(newGameEvents, ['session-newchat-1'])

  // 2. Virtual DOM #option_start_new_chat: host notification notifies script listeners WITHOUT looping back to onStartNewChat
  let onStartNewChatCount = 0
  const vdomHandle = installStVirtualDomHost({
    window: hostWin,
    document: hostDoc,
    ownerId: 'newchat-bidir-test',
    onStartNewChat() {
      onStartNewChatCount += 1
    },
  })
  const node = hostDoc.getElementById('option_start_new_chat')
  assert.ok(node)
  let scriptClicks = 0
  let scriptCustomEvents = 0
  node.addEventListener('click', () => { scriptClicks += 1 })
  node.addEventListener('dsh-st-start-new-chat', () => { scriptCustomEvents += 1 })

  const notified = notifyStVirtualDomNewChat({ sessionId: 'session-newchat-2', reason: 'startChat' }, { window: hostWin, document: hostDoc })
  assert.equal(notified, true)
  assert.equal(scriptClicks, 1)
  assert.equal(scriptCustomEvents, 1)
  assert.equal(onStartNewChatCount, 0, 'host-originated new chat notification must not re-trigger onStartNewChat')

  // Duplicate notification for the same sessionId is deduplicated
  assert.equal(notifyStVirtualDomNewChat({ sessionId: 'session-newchat-2' }, { window: hostWin, document: hostDoc }), false)
  assert.equal(scriptClicks, 1)

  // 3. Script-initiated click on #option_start_new_chat DOES trigger onStartNewChat
  node.click()
  assert.equal(onStartNewChatCount, 1)
  vdomHandle.uninstall()
})

test('回归 3：TavernHelper.getUserName() 与 SillyTavern.getContext().name1 一致并响应 playerName 变更', async () => {
  const run = helperHostHarness({
    sessionId: 'session-uname-1',
    chatId: 'chat-uname-1',
    playerName: '漂泊者',
    characterName: '今汐',
    messages: [],
  })
  const w = run.window
  assert.equal(typeof w.getUserName, 'function')
  assert.equal(typeof w.TavernHelper.getUserName, 'function')
  assert.equal(w.getUserName(), '漂泊者')
  assert.equal(w.TavernHelper.getUserName(), '漂泊者')
  assert.equal(w.TavernHelper.getUserName(), w.SillyTavern.getContext().name1)

  run.receive({
    type: 'dsh-tavern-helper-context',
    context: {
      sessionId: 'session-uname-1',
      chatId: 'chat-uname-1',
      playerName: '漂泊者',
      chatVariables: { playerName: '阿漂' },
      characterName: '今汐',
      messages: [],
    },
  })
  assert.equal(w.TavernHelper.getUserName(), '阿漂')
  assert.equal(w.SillyTavern.getContext().name1, '阿漂')
})

test('回归 4：SillyTavern.registerMacro / unregisterMacro 同步到服务端 macroState.custom 并参与主模型 Prompt 拼装', async () => {
  const chat = {
    id: 'chat-macro-1',
    sessionId: 'session-macro-1',
    cardPath: 'cards/log.json',
    cardName: '日志卡',
    macroState: { userName: '旅人', local: {}, global: {} },
    messages: [],
  }
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => chat,
    writeChat: async next => { Object.assign(chat, next) },
    readCard: async () => ({ name: '日志卡', path: 'cards/log.json' }),
    worldBooks: { bound: async () => ({ name: 'Book', entries: [] }) },
    scriptDispatch: { dispatch: async () => ({ handled: true }) },
  })
  const handlers = createTemplateHandlers({ tavernScriptHostAdapter: adapter, str: v => String(v ?? '') })
  const syncDone = []

  let run
  run = helperHostHarness({
    sessionId: 'session-macro-1',
    chatId: 'chat-macro-1',
    playerName: '旅人',
    characterName: '日志卡',
    messages: [],
  }, {
    onCall(msg) {
      if (msg.type === 'dsh-tavern-helper-call' && msg.method === 'syncTavernCustomMacros') {
        const p = handlers.syncTavernCustomMacros({ sessionId: 'session-macro-1', ...msg.args })
          .then(res => run.reply(msg, res), err => run.reply(msg, err.message, false))
        syncDone.push(p)
      }
    },
  })

  const ctx = run.window.SillyTavern.getContext()
  ctx.registerMacro('runtime_log', () => 'HP=98,MP=50')
  ctx.registerMacro('weather_tag', '暴雨')
  await Promise.resolve()
  await Promise.all(syncDone)

  assert.deepEqual(chat.macroState.custom, { runtime_log: 'HP=98,MP=50', weather_tag: '暴雨' })

  // Verify server-side preset macro resolution & ST request compilation both expand synced custom macros
  const presetResult = resolveRuntimePresetMacros({
    front: { entries: [{ id: 'f1', role: 'system', content: '当前状态：{{runtime_log}} / {{weather_tag}}' }] },
    middle: { entries: [] },
    back: { entries: [] },
  }, { charName: '日志卡', macroState: chat.macroState })
  assert.equal(presetResult.snapshot.front.entries[0].content, '当前状态：HP=98,MP=50 / 暴雨')

  const compiled = compileSillyTavernRequest({
    card: { name: '日志卡', description: '天气={{weather_tag}}' },
    preset: {
      entries: [
        { identifier: 'main', ordered: true, enabled: true, role: 'system', content: '状态={{runtime_log}}' },
        { identifier: 'charDescription', ordered: true, enabled: true, marker: true },
        { identifier: 'chatHistory', ordered: true, enabled: true, marker: true },
      ],
    },
    userName: '旅人',
    macroState: chat.macroState,
    resolveMacros: resolveRuntimeMacroText,
    history: [{ role: 'user', text: '查看{{runtime_log}}' }],
  })
  assert.ok(compiled.messages.some(m => m.content.includes('状态=HP=98,MP=50')))
  assert.ok(compiled.messages.some(m => m.content.includes('天气=暴雨')))
  assert.ok(compiled.messages.some(m => m.content.includes('查看HP=98,MP=50')))

  // Unregistering syncs removal to server
  ctx.unregisterMacro('weather_tag')
  await Promise.resolve()
  await Promise.all(syncDone)
  assert.deepEqual(chat.macroState.custom, { runtime_log: 'HP=98,MP=50' })
})

test('回归 5：/scripts/extensions/gallery/index.js 虚拟导出与 frame-document 内联 <script type="module"> ESM 重写', async () => {
  const html = [
    '<div id="app"></div>',
    '<script type="module">',
    'import { listGallery, showGallery } from "/scripts/extensions/gallery/index.js";',
    'const scriptMod = await import("/script.js");',
    'console.log(listGallery, showGallery, scriptMod);',
    '</script>',
  ].join('\n')
  const docHtml = helperClient.buildTavernFrameDocument({
    token: 'tok-esm-1',
    content: html,
    helperContext: {
      chatId: 'chat-esm-1',
      playerName: '旅人',
      characterName: '原著指导',
      messages: [],
    },
  })
  assert.ok(docHtml.includes('data-dsh-tavern-st-esm-shim'), 'frame document should inject ST ESM shim bootstrap')
  assert.ok(docHtml.includes('Promise.resolve(globalThis.__DSH_ST_ESM_SHIM__("/script.js"))'), 'dynamic import("/script.js") should be rewritten')
  assert.ok(docHtml.includes('data:text/javascript;charset=utf-8,'), 'static gallery import should be rewritten to self-contained data URL')
  assert.ok(!docHtml.includes('from "/scripts/extensions/gallery/index.js"'), 'raw gallery specifier must not remain')

  // Verify gallery virtual module exports & listGallery bridge
  const esmSrc = await readFile(new URL('../tavern-plugin/src/client/st-compat/esm-shim.js', import.meta.url), 'utf8')
  const fetchedCalls = []
  const fakeWin = {
    SillyTavern: {
      getContext: () => ({
        name2: '原著指导',
        getRequestHeaders: () => ({ 'X-CSRF-Token': 'dsh-tavern' }),
      }),
    },
    fetch: async (url, init) => {
      fetchedCalls.push({ url, body: JSON.parse(init.body) })
      return { ok: true, json: async () => [{ path: '/img/a.png' }] }
    },
  }
  vm.runInNewContext(`${esmSrc}\ninstallStEsmShim(fakeWin);`, { fakeWin })
  const galleryMod = fakeWin.__DSH_ST_ESM_SHIM__('/scripts/extensions/gallery/index.js')
  assert.equal(typeof galleryMod.listGallery, 'function')
  assert.equal(typeof galleryMod.showGallery, 'function')
  assert.equal(typeof galleryMod.getGalleryFolders, 'function')
  assert.equal(typeof galleryMod.refreshGallery, 'function')
  const images = await galleryMod.listGallery('原著指导')
  assert.deepEqual(images, [{ path: '/img/a.png' }])
  assert.deepEqual(fetchedCalls, [{ url: '/api/images/list', body: { folder: '原著指导' } }])
})

test('回归 6：POST /api/backends/chat-completions/generate 回退 DSH 模型时保留结构化 messages (system/user/assistant)', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-st-int-fallback-'))
  try {
    const received = []
    const gateway = createStCompatGateway({
      dataRoot,
      fallbackGenerate: async payload => {
        received.push(payload)
        return { text: '结构化回复', model: 'dsh-structured' }
      },
    })
    const gwFetch = createGatewayFetch(gateway, { 'x-dsh-tavern-session-id': 'session-msg-1' })
    const res = await gwFetch('/api/backends/chat-completions/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'dsh-default',
        temperature: 0.7,
        messages: [
          { role: 'system', content: '你是系统设定' },
          { role: 'user', content: [{ type: 'text', text: '第一段' }, { type: 'text', text: '第二段' }] },
          { role: 'assistant', content: '上一轮回答' },
          { role: 'user', content: '继续' },
        ],
      }),
    })
    assert.equal(res.status, 200)
    const json = await res.json()
    assert.equal(json.choices[0].message.content, '结构化回复')
    assert.equal(received.length, 1)
    assert.equal(received[0].sessionId, 'session-msg-1')
    assert.deepEqual(received[0].messages, [
      { role: 'system', content: '你是系统设定' },
      { role: 'user', content: '第一段\n第二段' },
      { role: 'assistant', content: '上一轮回答' },
      { role: 'user', content: '继续' },
    ])
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

test('回归 7：triggerSlash("/cut ...") 支持单索引/负数/闭区间/多段并校验非法范围', async () => {
  const slashSrc = await readFile(new URL('../tavern-plugin/src/client/st-compat/slash-commands.js', import.meta.url), 'utf8')
  const deletedCalls = []
  const fakeWin = {
    getLastMessageId: () => 5,
    deleteChatMessages: async ids => { deletedCalls.push(ids) },
    substitudeMacros: s => s,
  }
  vm.runInNewContext(`${slashSrc}\ninstallStSlashCommands({ window: fakeWin, fallbackTriggerSlash: async () => "fallback" });`, { fakeWin })

  // Inclusive range (/cut 1-3)
  await fakeWin.triggerSlash('/cut 1-3')
  assert.deepEqual(plain(deletedCalls.at(-1)), [1, 2, 3])

  // Negative index (/cut -1) -> resolves against total=6 => [5]
  await fakeWin.triggerSlash('/cut -1')
  assert.deepEqual(plain(deletedCalls.at(-1)), [5])

  // Multi-segment + out-of-bounds clamping (/cut 0 4-99) -> [0, 4, 5]
  await fakeWin.triggerSlash('/cut 0 4-99')
  assert.deepEqual(plain(deletedCalls.at(-1)), [0, 4, 5])

  // Invalid descending range must reject
  await assert.rejects(() => fakeWin.triggerSlash('/cut 4-2'), /无效的 \/cut 楼层范围/)

  // Invalid non-numeric arg must reject
  await assert.rejects(() => fakeWin.triggerSlash('/cut abc'), /无效的 \/cut 参数/)

  // Oversized range when total is unknown must reject
  const unboundedWin = {
    deleteChatMessages: async () => {},
    substitudeMacros: s => s,
  }
  vm.runInNewContext(`${slashSrc}\ninstallStSlashCommands({ window: unboundedWin });`, { unboundedWin })
  await assert.rejects(() => unboundedWin.triggerSlash('/cut 0-20000'), /删除范围过大/)
})

test('回归 8：TavernHelper._th_impl 与 TavernHelper._bind 支持子 iframe 绑定与诊断日志', async () => {
  const compatSrc = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-compat-api.js', import.meta.url), 'utf8')
  const logs = []
  const extWrites = []
  const listeners = new Map()
  const fakeWin = {
    console: {
      log: (...args) => logs.push(['log', ...args]),
      info: (...args) => logs.push(['info', ...args]),
      warn: (...args) => logs.push(['warn', ...args]),
      error: (...args) => logs.push(['error', ...args]),
    },
    SillyTavern: {
      getContext: () => ({
        writeExtensionField: async (cid, k, v) => { extWrites.push([cid, k, v]); return true },
      }),
    },
    eventOn: (name, fn) => {
      listeners.set(name, (listeners.get(name) || []).concat([fn]))
      return { stop: () => listeners.set(name, (listeners.get(name) || []).filter(x => x !== fn)) }
    },
    eventRemoveListener: (name, fn) => listeners.set(name, (listeners.get(name) || []).filter(x => x !== fn)),
    getIframeName: () => 'host-frame',
    getCurrentMessageId: () => 2,
    TavernHelper: {},
  }
  vm.runInNewContext(`${compatSrc}\ninstallTavernHelperCompatibilityApi({ window: fakeWin, context: () => ({}), request: async () => ({}), installPromptApi: () => {}, tavernEvents: {} });`, { fakeWin })

  // _th_impl
  assert.ok(fakeWin.TavernHelper._th_impl)
  assert.equal(fakeWin._th_impl, fakeWin.TavernHelper._th_impl)
  fakeWin.TavernHelper._th_impl._log('道渊EXPR', 'error', '测试诊断')
  assert.deepEqual(logs, [['error', '[道渊EXPR]', '测试诊断']])
  assert.equal(await fakeWin.TavernHelper._th_impl.writeExtensionField(0, 'k', 'v'), true)
  assert.deepEqual(extWrites, [[0, 'k', 'v']])

  // _bind (mimics 原著指导 child iframe bootstrap)
  assert.ok(fakeWin.TavernHelper._bind)
  const pagehideHandlers = []
  const childWin = {
    name: 'TH-message--7--99001_1',
    reloaded: false,
    location: { reload() { childWin.reloaded = true } },
    addEventListener(ev, fn) { if (ev === 'pagehide') pagehideHandlers.push(fn) },
  }
  for (const [k, fn] of Object.entries(fakeWin.TavernHelper._bind)) {
    childWin[k.replace('_', '')] = fn.bind(childWin)
  }
  assert.equal(childWin.getIframeName(), 'TH-message--7--99001_1')
  assert.equal(childWin.getMessageId(), 7)
  assert.equal(childWin.getCurrentMessageId(), 7)
  assert.equal(childWin.getScriptId(), 'TH-message--7--99001_1')
  childWin.reloadIframe()
  assert.equal(childWin.reloaded, true)

  const cb = () => {}
  childWin.eventOn('MESSAGE_RECEIVED', cb)
  assert.equal((listeners.get('MESSAGE_RECEIVED') || []).length, 1)
  for (const h of pagehideHandlers) h()
  assert.equal((listeners.get('MESSAGE_RECEIVED') || []).length, 0)
})

test('回归 9：/api/chats/import 返回 fileNames、/api/chats/get 删后回读返回空数组且支持 /lib/jquery-3.5.1.min.js', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-st-int-chats-'))
  try {
    const gateway = createStCompatGateway({
      dataRoot,
      chatForSession: async sid => ({
        id: 'chat-active-1',
        sessionId: sid,
        title: '主线存档',
        cardName: '原著指导',
        messages: [{ role: 'assistant', content: '活跃会话正文' }],
      }),
    })
    const gwFetch = createGatewayFetch(gateway, { 'x-dsh-tavern-session-id': 'sess-active-1' })

    // 1. /api/chats/import returns fileNames array
    const impRes = await gwFetch('/api/chats/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        avatar_url: '原著指导.png',
        file_name: 'work-slot-1',
        chat: [{ user_name: 'User', character_name: '原著指导' }, { name: '原著指导', is_user: false, mes: '工作副本' }],
      }),
    })
    assert.equal(impRes.status, 200)
    const impJson = await impRes.json()
    assert.deepEqual(impJson.fileNames, ['work-slot-1.jsonl'])
    assert.equal(impJson.result, 'work-slot-1.jsonl')

    // 2. Reading imported working chat returns its rows
    const read1 = await (await gwFetch('/api/chats/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: '原著指导.png', file_name: 'work-slot-1' }),
    })).json()
    assert.equal(read1.length, 2)
    assert.equal(read1[1].mes, '工作副本')

    // 3. After /api/chats/delete, readback with allow_not_found must return [] (NOT fall back to active session)
    const delRes = await gwFetch('/api/chats/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: '原著指导.png', chatfile: 'work-slot-1' }),
    })
    assert.equal(delRes.status, 200)
    const readAfterDel = await (await gwFetch('/api/chats/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: '原著指导.png', file_name: 'work-slot-1', allow_not_found: true }),
    })).json()
    assert.deepEqual(readAfterDel, [])

    // 4. Active session read still works when file_name matches active session or is omitted
    const readActiveByTitle = await (await gwFetch('/api/chats/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: '原著指导.png', file_name: '主线存档' }),
    })).json()
    assert.equal(readActiveByTitle.length, 2)
    assert.equal(readActiveByTitle[1].mes, '活跃会话正文')

    const readActiveEmpty = await (await gwFetch('/api/chats/get', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar_url: '原著指导.png' }),
    })).json()
    assert.equal(readActiveEmpty.length, 2)

    // 5. /lib/jquery-3.5.1.min.js & /lib/jquery.min.js serve bundled jQuery
    for (const p of ['/lib/jquery-3.5.1.min.js', '/lib/jquery.min.js']) {
      const jq = await gwFetch(p, { method: 'GET' })
      assert.equal(jq.status, 200)
      assert.match(String(jq.headers['content-type'] || ''), /javascript/i)
      assert.ok((await jq.text()).length > 1000)
    }

    // 6. /api/extensions/install returns HTTP 501 so StageDog sees !res.ok
    const extInstall = await gwFetch('/api/extensions/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://github.com/example/MissingExt' }),
    })
    assert.equal(extInstall.status, 501)
    assert.equal(extInstall.ok, false)
    const extJson = await extInstall.json()
    assert.equal(extJson.unsupported, true)
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

test('回归 10：信任模式默认开启并放开 referrerPolicy，显式关闭时保持严格沙箱', async () => {
  // 1. frame-document referrer meta: default is trusted (strict-origin-when-cross-origin)
  const defaultHtml = helperClient.buildTavernFrameDocument({
    token: 'tok-default',
    content: '<div>hello</div>',
  })
  assert.ok(defaultHtml.includes('<meta name="referrer" content="strict-origin-when-cross-origin">'))
  assert.ok(!defaultHtml.includes('<meta name="referrer" content="no-referrer">'))

  const untrustedHtml = helperClient.buildTavernFrameDocument({
    token: 'tok-untrusted',
    content: '<div>hello</div>',
    trustedCardMode: false,
  })
  assert.ok(untrustedHtml.includes('<meta name="referrer" content="no-referrer">'))
  assert.ok(!untrustedHtml.includes('strict-origin-when-cross-origin'))

  const trustedHtml = helperClient.buildTavernFrameDocument({
    token: 'tok-trusted',
    content: '<div>hello</div>',
    trustedCardMode: true,
  })
  assert.ok(trustedHtml.includes('<meta name="referrer" content="strict-origin-when-cross-origin">'))
  assert.ok(!trustedHtml.includes('<meta name="referrer" content="no-referrer">'))

  // 2. message-frame.js sandbox & referrerPolicy props default to trusted (trustedCardMode !== false)
  const messageFrameSrc = await readFile(new URL('../tavern-plugin/src/client/ui/message-frame.js', import.meta.url), 'utf8')
  assert.match(messageFrameSrc, /sandbox:\s*document\.trustedCardMode\s*!==\s*false\s*\?\s*undefined\s*:\s*"allow-scripts"/)
  assert.match(messageFrameSrc, /referrerPolicy:\s*document\.trustedCardMode\s*!==\s*false\s*\?\s*"strict-origin-when-cross-origin"\s*:\s*"no-referrer"/)

  // 3. helper-host.js buildTavernHelperScriptDocument default is trusted; explicit false is sandboxed
  const defaultHelperDoc = helperClient.buildTavernHelperScriptDocument({
    token: 'tok-helper-default',
    scripts: [{ id: 's1', content: 'void 0' }],
    context: {},
  })
  assert.ok(defaultHelperDoc.includes('<meta name="referrer" content="strict-origin-when-cross-origin">'))
  assert.ok(defaultHelperDoc.includes('__dshTavernPrepareTrustedHost'))

  const untrustedHelperDoc = helperClient.buildTavernHelperScriptDocument({
    token: 'tok-helper-untrusted',
    scripts: [{ id: 's1', content: 'void 0' }],
    context: {},
    trustedCardMode: false,
  })
  assert.ok(untrustedHelperDoc.includes('<meta name="referrer" content="no-referrer">'))
  assert.ok(!untrustedHelperDoc.includes('__dshTavernPrepareTrustedHost'))

  // 4. message-frame-lifecycle defaults trustedCardMode to true, preserves explicit false
  const defaultLifecycle = helperClient.createTavernMessageFrameLifecycle({ content: '<div>hi</div>', sessionId: 's1', turn: 1 })
  assert.equal(defaultLifecycle.snapshot().visibleDocument.trustedCardMode, true)
  const untrustedLifecycle = helperClient.createTavernMessageFrameLifecycle({ content: '<div>hi</div>', sessionId: 's1', turn: 1, trustedCardMode: false })
  assert.equal(untrustedLifecycle.snapshot().visibleDocument.trustedCardMode, false)

  // 5. helper-script-runtime defaults to trusted when tavernRuntimePolicy is omitted, falls back when false
  const createdFrames = []
  const fakeWindow = {
    crypto: { randomUUID: () => 'rt-tok' },
    setTimeout,
    clearTimeout,
    addEventListener() {},
    removeEventListener() {},
  }
  const fakeDoc = {
    body: { childNodes: [], appendChild() {} },
    createElement(tag) {
      if (tag === 'div') return { isConnected: true, appendChild() {}, remove() {}, style: {} }
      if (tag !== 'iframe') return { appendChild() {}, remove() {} }
      const frame = { contentWindow: { postMessage() {} }, addEventListener() {}, remove() {} }
      createdFrames.push(frame)
      return frame
    },
  }
  const runtime = helperClient.createTavernHelperScriptRuntime({ window: fakeWindow, document: fakeDoc, reportError() {}, resolveError() {} })
  runtime.sync('s1', { chatId: 'c1', tavernHelper: { messages: [] }, tavernHelperScripts: [{ id: 'a', content: 'void 0' }] })
  assert.equal(createdFrames.length, 1)
  assert.equal(createdFrames[0].sandbox, undefined)
  assert.equal(createdFrames[0].referrerPolicy, 'strict-origin-when-cross-origin')

  runtime.sync('s1', { chatId: 'c1', tavernRuntimePolicy: { trustedCardMode: false }, tavernHelper: { messages: [] }, tavernHelperScripts: [{ id: 'a', content: 'void 0' }] })
  assert.equal(createdFrames.length, 2)
  assert.equal(createdFrames[1].sandbox, 'allow-scripts')
  assert.equal(createdFrames[1].referrerPolicy, 'no-referrer')
  runtime.dispose()
})

function deferredAction() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function waitForAction(predicate, milliseconds = 1500) {
  const startedAt = Date.now()
  while (!predicate()) {
    if (Date.now() - startedAt > milliseconds) throw new Error('timed out waiting for helper state')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

test('extension field patches keep edits made while a previous save is in flight', async () => {
  const started = deferredAction()
  const release = deferredAction()
  const requests = []
  const context = {
    sessionId: 'session-inflight',
    chatId: 'chat-inflight',
    playerName: 'Tester',
    characterName: 'Inflight Card',
    character: {
      name: 'Inflight Card',
      path: 'cards/inflight.json',
      avatar: 'Inflight Card.png',
      description: 'body',
      data: { name: 'Inflight Card', description: 'body', extensions: { existing: 'keep' } },
    },
    messages: [],
  }
  const run = helperHostHarness(context, {
    fetch: async (url, init = {}) => {
      requests.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) })
      if (requests.length === 1) {
        started.resolve()
        await release.promise
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
  })
  const ctx = run.window.SillyTavern.getContext()
  const first = ctx.writeExtensionField(0, 'first', { value: 1 })
  await waitForAction(() => requests.length === 1)
  const second = ctx.writeExtensionField(0, 'second', { value: 2 })
  release.resolve()
  assert.equal(await first, true)
  assert.equal(await second, true)
  assert.equal(requests.length, 2)
  assert.deepEqual(requests[0].body.data.extensions, { first: { value: 1 } })
  assert.deepEqual(requests[1].body.data.extensions, { second: { value: 2 } })
  assert.equal(requests[0].body.data.description, undefined)
  assert.equal(requests[1].body.data.description, undefined)
  assert.deepEqual(ctx.characters[0].data.extensions.first, { value: 1 })
  assert.deepEqual(ctx.characters[0].data.extensions.second, { value: 2 })
  assert.equal(ctx.characters[0].data.extensions.existing, 'keep')
})

test('debounced extension patches stay isolated across chats and cards', async () => {
  const requests = []
  const run = helperHostHarness({
    sessionId: 'session-card-a',
    chatId: 'chat-card-a',
    playerName: 'Tester',
    characterName: 'Card A',
    character: {
      name: 'Card A',
      path: 'cards/card-a.json',
      avatar: 'Card A.png',
      description: 'A body',
      data: { name: 'Card A', description: 'A body', extensions: { owned: 'A' } },
    },
    messages: [],
  }, {
    fetch: async (url, init = {}) => {
      requests.push({ url: String(url), headers: init.headers, body: JSON.parse(init.body) })
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    },
  })
  const ctx = run.window.SillyTavern.getContext()
  const first = ctx.writeExtensionField(0, 'fromA', 1)
  run.receive({
    type: 'dsh-tavern-helper-context',
    context: {
      sessionId: 'session-card-b',
      chatId: 'chat-card-b',
      playerName: 'Tester',
      characterName: 'Card B',
      character: {
        name: 'Card B',
        path: 'cards/card-b.json',
        avatar: 'Card B.png',
        description: 'B body',
        data: { name: 'Card B', description: 'B body', extensions: { owned: 'B' } },
      },
      messages: [],
    },
  })
  await waitForAction(() => ctx.characters[0]?.name === 'Card B')
  const second = ctx.writeExtensionField(0, 'fromB', 2)
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.equal(requests.length, 2)
  const requestA = requests.find(item => item.body.data.extensions.fromA === 1)
  const requestB = requests.find(item => item.body.data.extensions.fromB === 2)
  assert.ok(requestA && requestB)
  assert.equal(requestA.body.avatar, 'Card A.png')
  assert.equal(requestB.body.avatar, 'Card B.png')
  assert.equal(requestA.headers['X-DSH-Tavern-Session-Id'], 'session-card-a')
  assert.equal(requestB.headers['X-DSH-Tavern-Session-Id'], 'session-card-b')
  assert.deepEqual(requestA.body.data.extensions, { fromA: 1 })
  assert.deepEqual(requestB.body.data.extensions, { fromB: 2 })
})
