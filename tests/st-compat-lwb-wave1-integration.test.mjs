import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

import { projectTavernHelperContext } from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import { hasTavernScriptRuntime } from '../tavern-plugin/lib/domain/tavern-helper-scripts.js'
import * as stLwbStreamingClient from '../tavern-plugin/src/client/st-compat/lwb-streaming.js'
import * as stLwbTasksClient from '../tavern-plugin/src/client/st-compat/lwb-tasks-runtime.js'
import * as stVirtualDomClient from '../tavern-plugin/src/client/st-compat/virtual-dom-host.js'
import { helperClient } from './fixtures/helper-host-harness.mjs'

function encodeBase64UrlUtf8(text) {
  return Buffer.from(String(text), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

async function loadStCompatIndexInWindow(win) {
  const [eventsSrc, httpSrc, esmSrc, indexRaw] = await Promise.all([
    readFile(new URL('../tavern-plugin/src/client/st-compat/tavern-events.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/st-compat/http-interceptor.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/st-compat/esm-shim.js', import.meta.url), 'utf8'),
    readFile(new URL('../tavern-plugin/src/client/st-compat/index.js', import.meta.url), 'utf8'),
  ])
  const strippedIndex = indexRaw.replace(/^\s*\/\/\s*@include[^\n]*$/gm, '')
  const factory = new Function(
    'window',
    'stLwbStreamingClient',
    'stLwbTasksClient',
    'stVirtualDomClient',
    `${eventsSrc}\n${httpSrc}\n${esmSrc}\n${strippedIndex}\nreturn { ST_TAVERN_EVENTS, registerStCompatHostBridge, createStCompatLwbBridge, installStEsmShim, rewriteStEsmImports };`
  )
  return factory(win, stLwbStreamingClient, stLwbTasksClient, stVirtualDomClient)
}

async function loadSlashCommandsInstaller() {
  const src = await readFile(new URL('../tavern-plugin/src/client/st-compat/slash-commands.js', import.meta.url), 'utf8')
  const factory = new Function(`${src}\nreturn installStSlashCommands;`)
  return factory()
}

async function loadContextRegistryCreator() {
  const src = await readFile(new URL('../tavern-plugin/src/client/st-compat/context-registry.js', import.meta.url), 'utf8')
  const factory = new Function(`${src}\nreturn installStVirtualContext;`)
  return factory()
}

test('projectTavernHelperContext passes through card.data.extensions["xiaobaix-tasks"] and context-registry hydrates it', async () => {
  const rubyTasks = {
    tasks: [
      {
        id: 'ruby-init',
        name: 'ruby_init',
        triggerTiming: 'initialization',
        interval: 0,
        disabled: false,
        commands: '<<taskjs>>window.__initRan = true;<</taskjs>>',
      },
      {
        id: 'ruby-btn',
        name: 'ruby_summary_btn',
        buttonActivated: true,
        interval: 0,
        disabled: false,
        commands: '/echo clicked',
      },
    ],
  }

  const chat = {
    id: 'chat-ruby-1',
    mode: 'story',
    cardPath: 'cards/ruby.json',
    cardName: 'Ruby',
    messages: [
      { role: 'assistant', text: '欢迎来到红宝石书店。', swipes: ['欢迎来到红宝石书店。'], swipeId: 0 },
    ],
    cardDefinitionSnapshot: {
      name: 'Ruby',
      data: {
        name: 'Ruby',
        extensions: {
          'xiaobaix-tasks': rubyTasks,
        },
      },
    },
  }

  assert.equal(hasTavernScriptRuntime(chat, []), true, 'pure xiaobaix-tasks card activates script runtime')

  const projected = projectTavernHelperContext(chat)
  assert.deepEqual(projected.xiaobaixTasks, rubyTasks)

  // Verify context-registry hydrates state.xiaobaixTasks onto SillyTavern.getContext().characters[0].data.extensions["xiaobaix-tasks"]
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/' })
  const win = dom.window
  const createContextRegistry = await loadContextRegistryCreator()
  const state = {
    ...projected,
    characterName: 'Ruby',
    playerName: 'Player',
    character: { name: 'Ruby', path: 'cards/ruby.json' },
  }
  const facade = {
    eventSource: new EventEmitter(),
    event_types: { MESSAGE_RECEIVED: 'MESSAGE_RECEIVED' },
    getRequestHeaders: () => ({}),
  }
  createContextRegistry({
    window: win,
    facade,
    context: () => state,
    readCharacter: () => state.character,
    copy: v => JSON.parse(JSON.stringify(v)),
    request: async () => ({}),
  })
  assert.equal(facade.characters.length, 1)
  assert.deepEqual(facade.characters[0].data.extensions['xiaobaix-tasks'], rubyTasks)
})

test('st-compat unified LWB bridge manages window.__dshStCompat.lwb and yields to external full plugin', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/' })
  const win = dom.window
  const compat = await loadStCompatIndexInWindow(win)
  compat.registerStCompatHostBridge({ window: win, virtualDom: stVirtualDomClient })

  assert.ok(win.__dshStCompat)
  assert.ok(win.__dshStCompat.lwb)
  assert.equal(typeof win.__dshStCompat.lwb.install, 'function')
  assert.equal(typeof win.__dshStCompat.lwb.getButtonActivatedTasks, 'function')
  assert.equal(typeof win.__dshStCompat.rewriteStEsmImports, 'function')

  // Simulate an external full LittleWhiteBox plugin already mounted on a target iframe window
  const iframeDom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/' })
  const iframeWin = iframeDom.window
  const externalStreaming = { external: true }
  const externalTasks = { exec: () => 'external-exec' }
  iframeWin.xiaobaixStreamingGeneration = externalStreaming
  iframeWin.__XB_TASKS_FACADE__ = true
  iframeWin.XBTasks = externalTasks

  const handle = win.__dshStCompat.lwb.install({ window: iframeWin })
  assert.equal(handle.yielded, true)
  assert.equal(handle.streaming.yielded, true)
  assert.equal(handle.tasks.yielded, true)
  assert.strictEqual(iframeWin.xiaobaixStreamingGeneration, externalStreaming)
  assert.strictEqual(iframeWin.XBTasks, externalTasks)
  handle.dispose()
})

test('Wave 1 E2E: RUBY-style xiaobaix-tasks card orchestrates M1 (Slash+Worldbook) + M2 (/xbgenraw) + M3 (<<taskjs>> & buttons)', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/' })
  const win = dom.window
  const eventSource = new EventEmitter()
  const compat = await loadStCompatIndexInWindow(win)
  const installStSlashCommands = await loadSlashCommandsInstaller()

  // Register unified st-compat host bridge on win
  compat.registerStCompatHostBridge({ window: win, virtualDom: stVirtualDomClient })

  // Worldbook backing store for M1 commands (/getcharbook, /findentry, /getentryfield, /setentryfield)
  const worldbooks = {
    RubyLore: [
      {
        uid: 101,
        name: 'RubyMemory',
        comment: 'RubyMemory',
        enabled: true,
        strategy: { type: 'selective', keys: ['ruby', 'memory'], keys_secondary: { logic: 'and_any', keys: [] } },
        position: { type: 'after_character_definition', role: 'system', depth: 0, order: 50 },
        content: '初始记忆：红宝石书店刚开门。',
      },
    ],
  }
  const chatVars = {}
  const capturedGenerateRawCalls = []

  const top64SystemPrompt = encodeBase64UrlUtf8('你是红宝石书店的记忆整理助手，请总结近期对话。')

  const rubyInitCode = [
    '<<taskjs>>',
    'const scriptMod = await import("/script.js");',
    'this.__rubyE2E.importedCharName = scriptMod.name2;',
    'addFloorListener(async ({ currentFloor }) => {',
    '  const book = await STscript("/getcharbook");',
    '  const uid = await STscript(`/findentry file=${book} field=comment RubyMemory`);',
    '  await STscript(`/setentryfield file=${book} uid=${uid} field=content 楼层${currentFloor}已记录：玩家在书店挑选了新书。`);',
    '  this.__rubyE2E.floorUpdated = currentFloor;',
    '});',
    'this.XBTasks.setProps("ruby_summary_btn", { interval: 0, buttonActivated: true });',
    'this.__rubyE2E.initCompleted = true;',
    '<</taskjs>>',
  ].join('\n')

  const rubySummaryBtnCode = [
    '<<taskjs>>',
    'const book = await STscript("/getcharbook");',
    'const uid = await STscript(`/findentry file=${book} field=comment RubyMemory`);',
    'const prevMemory = await STscript(`/getentryfield file=${book} field=content ${uid}`);',
    `const summary = await STscript(\`/xbgenraw nonstream=true top64=${top64SystemPrompt} 历史：{$history2}｜世界书：{$worldInfo}｜前情：\${prevMemory}\`);`,
    'await STscript(`/setentryfield file=${book} uid=${uid} field=content ${summary}`);',
    'await STscript(`/xbsetvar key=ruby_last_summary ${summary}`);',
    'this.__rubyE2E.lastSummary = summary;',
    'return summary;',
    '<</taskjs>>',
  ].join('\n')

  const rubyCardTasks = [
    {
      id: 'ruby-init-task',
      name: 'ruby_init',
      triggerTiming: 'initialization',
      interval: 0,
      disabled: false,
      commands: rubyInitCode,
    },
    {
      id: 'ruby-summary-btn',
      name: 'ruby_summary_btn',
      buttonActivated: true,
      interval: 2,
      disabled: false,
      commands: rubySummaryBtnCode,
    },
  ]

  const stCtx = {
    characterId: 0,
    this_chid: 0,
    name1: 'Player',
    name2: 'Ruby',
    chat: [
      { is_user: true, name: 'Player', mes: '今天书店有什么新书？' },
      { is_user: false, name: 'Ruby', mes: '刚到了一批星图手记。' },
    ],
    characters: [
      {
        name: 'Ruby',
        data: {
          name: 'Ruby',
          extensions: {
            world: 'RubyLore',
            'xiaobaix-tasks': {
              tasks: rubyCardTasks,
            },
          },
        },
      },
    ],
    chatMetadata: { variables: chatVars },
    extensionSettings: { LittleWhiteBox: { tasks: { globalTasks: [], presetTasks: [] } } },
    worldInfo: '红宝石书店位于老城区转角。',
    eventSource,
    eventTypes: compat.ST_TAVERN_EVENTS,
    substituteParams(text) {
      return String(text ?? '')
        .replace(/\{\{\s*user\s*\}\}/gi, 'Player')
        .replace(/\{\{\s*char\s*\}\}/gi, 'Ruby')
    },
    saveSettingsDebounced() {},
    writeExtensionField() { return Promise.resolve() },
    async generateRaw(config) {
      capturedGenerateRawCalls.push(config)
      return '摘要：玩家在红宝石书店选了星图手记。'
    },
  }

  win.__rubyE2E = {}
  win.SillyTavern = { getContext: () => stCtx }
  win.getCharWorldbookNames = () => ({ primary: 'RubyLore', additional: [] })
  win.getWorldbook = async name => JSON.parse(JSON.stringify(worldbooks[name] || []))
  win.updateWorldbookWith = async (name, updater) => {
    const current = JSON.parse(JSON.stringify(worldbooks[name] || []))
    const next = await updater(current)
    const finalEntries = next === undefined ? current : next
    worldbooks[name] = JSON.parse(JSON.stringify(finalEntries))
    return JSON.parse(JSON.stringify(finalEntries))
  }
  win.replaceWorldbook = async (name, entries) => {
    worldbooks[name] = JSON.parse(JSON.stringify(entries))
    return true
  }
  win.getVariables = () => ({ ...chatVars })
  win.replaceVariables = async next => {
    for (const k of Object.keys(chatVars)) delete chatVars[k]
    Object.assign(chatVars, next)
    return chatVars
  }

  // Install M1 (Slash commands)
  installStSlashCommands({ window: win, fallbackTriggerSlash: async () => '' })

  // Install M2 + M3 via unified st-compat LWB bridge
  const lwbHandle = win.__dshStCompat.lwb.install({
    window: win,
    tasksOptions: { runInitOnInstall: false },
  })
  assert.equal(lwbHandle.installed, true)
  assert.equal(lwbHandle.yielded, false)

  // In Node JSDOM tests, globalThis !== win; mirror __DSH_ST_ESM_SHIM__ onto globalThis during the test
  // (in a real browser iframe, globalThis === window).
  const prevGlobalEsmShim = globalThis.__DSH_ST_ESM_SHIM__
  globalThis.__DSH_ST_ESM_SHIM__ = win.__DSH_ST_ESM_SHIM__
  try {
    // Step 1: Run initialization tasks (<<taskjs>> + import("/script.js") + addFloorListener + XBTasks.setProps)
    await lwbHandle.tasks.runInitializationTasks()
    assert.equal(win.__rubyE2E.initCompleted, true)
    assert.equal(win.__rubyE2E.importedCharName, 'Ruby')
    assert.equal(win.XBTasks.character.find(t => t.name === 'ruby_summary_btn').interval, 0)

    // Step 2: Emit CHARACTER_MESSAGE_RENDERED -> floor listener updates worldbook entry via M1 slash commands
    stCtx.chat.push({ is_user: false, name: 'Ruby', mes: '这本手记就留给你啦。' })
    eventSource.emit(compat.ST_TAVERN_EVENTS.CHARACTER_MESSAGE_RENDERED, 2)
    await new Promise(resolve => setTimeout(resolve, 40))

    assert.equal(win.__rubyE2E.floorUpdated, 2)
    assert.equal(worldbooks.RubyLore[0].content, '楼层2已记录：玩家在书店挑选了新书。')

    // Step 3: Verify buttonActivated task is surfaced and executes M1 + M2 (/xbgenraw top64=...) + M3 end-to-end
    const btnTasks = win.__dshStCompat.lwb.getButtonActivatedTasks(win)
    assert.equal(btnTasks.length, 1)
    assert.equal(btnTasks[0].name, 'ruby_summary_btn')
    assert.equal(btnTasks[0].scriptId, '__lwb_task__')

    const execResult = await btnTasks[0].run()
    assert.equal(execResult, '摘要：玩家在红宝石书店选了星图手记。')
    assert.equal(win.__rubyE2E.lastSummary, '摘要：玩家在红宝石书店选了星图手记。')

    // Verify M2 decoded UTF-8 top64 system prompt and expanded {$history2} & {$worldInfo}
    assert.equal(capturedGenerateRawCalls.length, 1)
    const orderedPrompts = capturedGenerateRawCalls[0].ordered_prompts
    assert.equal(orderedPrompts[0].role, 'system')
    assert.equal(orderedPrompts[0].content, '你是红宝石书店的记忆整理助手，请总结近期对话。')
    const userPrompt = orderedPrompts.find(p => p.role === 'user')?.content || ''
    assert.match(userPrompt, /星图手记/)
    assert.match(userPrompt, /红宝石书店位于老城区转角/)

    // Verify M1 /setentryfield + /xbsetvar persisted the generated summary
    assert.equal(worldbooks.RubyLore[0].content, '摘要：玩家在红宝石书店选了星图手记。')
    const storedVar = await win.triggerSlash('/xbgetvar key=ruby_last_summary')
    assert.equal(storedVar, '摘要：玩家在红宝石书店选了星图手记。')
  } finally {
    if (prevGlobalEsmShim === undefined) delete globalThis.__DSH_ST_ESM_SHIM__
    else globalThis.__DSH_ST_ESM_SHIM__ = prevGlobalEsmShim
    lwbHandle.dispose()
  }
})

test('helper-script-runtime surfaces LWB buttonActivated tasks in onButtons and triggerButton invokes XBTasks.exec', async () => {
  const publishedButtons = []
  const execLog = []
  const createdFrames = []
  const messageListeners = []

  const fakeWindow = {
    crypto: { randomUUID: () => 'lwb-rt-tok' },
    setTimeout,
    clearTimeout,
    addEventListener(type, fn) {
      if (type === 'message') messageListeners.push(fn)
    },
    removeEventListener(type, fn) {
      if (type === 'message') {
        const idx = messageListeners.indexOf(fn)
        if (idx >= 0) messageListeners.splice(idx, 1)
      }
    },
  }

  const fakeDoc = {
    body: { childNodes: [], appendChild() {} },
    createElement(tag) {
      if (tag === 'div') return { isConnected: true, appendChild() {}, remove() {}, style: {} }
      if (tag !== 'iframe') return { appendChild() {}, remove() {} }
      const frame = {
        contentWindow: {
          postMessage() {},
          XBTasks: {
            exec: async name => {
              execLog.push(name)
              return `executed:${name}`
            },
          },
        },
        addEventListener() {},
        remove() {},
      }
      createdFrames.push(frame)
      return frame
    },
  }

  const runtime = helperClient.createTavernHelperScriptRuntime({
    window: fakeWindow,
    document: fakeDoc,
    reportError() {},
    resolveError() {},
    onButtons(buttons) {
      publishedButtons.push(buttons)
    },
  })

  const rubyTasks = {
    tasks: [
      {
        id: 'ruby-btn-1',
        name: 'ruby_summary_btn',
        buttonActivated: true,
        interval: 0,
        disabled: false,
        commands: '/echo hi',
      },
    ],
  }

  runtime.sync('session-ruby-btn', {
    chatId: 'chat-ruby-btn',
    playerName: 'Player',
    card: { name: 'Ruby' },
    tavernHelperScripts: [],
    tavernHelper: {
      version: 1,
      chatId: 'chat-ruby-btn',
      stateRevision: 1,
      lifecycleRevision: 1,
      messages: [],
      turnMessageIds: {},
      chatVariables: {},
      scriptVariables: {},
      xiaobaixTasks: rubyTasks,
    },
  })

  assert.equal(createdFrames.length, 1, 'pure xiaobaix-tasks card mounts shared script frame via synthetic host')
  const frame = createdFrames[0]
  const docToken = runtime.inspect().documentToken || 'lwb-rt-tok'

  // Activate document if deferred, then simulate subscriptions-ready message from iframe carrying lwbButtons
  for (const listener of messageListeners) {
    listener({
      source: frame.contentWindow,
      data: {
        type: 'dsh-tavern-helper-document',
        token: 'lwb-rt-tok',
        documentToken: docToken,
      },
    })
    listener({
      source: frame.contentWindow,
      data: {
        type: 'dsh-tavern-helper-subscriptions',
        token: docToken,
        names: [],
        ready: true,
        scripts: [{ id: '__dsh_lwb_tasks_host__', names: [], ready: true, failed: false }],
        buttons: {},
        lwbButtons: [{ id: 'ruby-btn-1', scriptId: '__lwb_task__', name: 'ruby_summary_btn', scope: 'character' }],
      },
    })
  }

  const latestButtons = publishedButtons[publishedButtons.length - 1] || []
  assert.ok(
    latestButtons.some(b => b.scriptId === '__lwb_task__' && b.name === 'ruby_summary_btn'),
    `expected LWB button in onButtons, got: ${JSON.stringify(latestButtons)}`
  )

  const result = await runtime.triggerButton('__lwb_task__', 'ruby_summary_btn')
  assert.equal(result, 'executed:ruby_summary_btn')
  assert.deepEqual(execLog, ['ruby_summary_btn'])

  runtime.dispose()
})
