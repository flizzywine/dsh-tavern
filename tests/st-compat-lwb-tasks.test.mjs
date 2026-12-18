import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

import {
  getButtonActivatedTasks,
  installLwbTasksRuntime,
  parseTaskCommands,
} from '../tavern-plugin/src/client/st-compat/lwb-tasks-runtime.js'
import {
  hasLwbCardExtensions,
  hasTavernScriptRuntime,
} from '../tavern-plugin/lib/domain/tavern-helper-scripts.js'

const ST_EVENTS = Object.freeze({
  MESSAGE_RECEIVED: 'MESSAGE_RECEIVED',
  CHARACTER_MESSAGE_RENDERED: 'character_message_rendered',
  USER_MESSAGE_RENDERED: 'user_message_rendered',
  CHAT_CHANGED: 'CHAT_CHANGED',
  CHAT_CREATED: 'CHAT_CREATED',
})

function createMockEnv({
  characterTasks = [],
  globalTasks = [],
  presetTasks = [],
  chat = [],
  macros = {},
  slashHandler = null,
} = {}) {
  const dom = new JSDOM('<!doctype html><html><body><button id="btn">Click</button></body></html>', {
    url: 'http://localhost:3000/',
  })
  const win = dom.window
  const eventSource = new EventEmitter()
  const slashCalls = []
  let savedSettingsCount = 0
  let savedCharWrites = 0

  const ctx = {
    characterId: 0,
    this_chid: 0,
    name1: 'Player',
    name2: 'Ruby',
    chat: chat.slice(),
    characters: [
      {
        name: 'Ruby',
        data: {
          name: 'Ruby',
          extensions: {
            'xiaobaix-tasks': {
              tasks: characterTasks,
            },
          },
        },
      },
    ],
    extensionSettings: {
      LittleWhiteBox: {
        tasks: {
          globalTasks,
          presetTasks,
        },
      },
    },
    eventSource,
    eventTypes: ST_EVENTS,
    substituteParams(text) {
      let out = String(text ?? '')
      out = out.replace(/\{\{\s*user\s*\}\}/gi, ctx.name1)
      out = out.replace(/\{\{\s*char\s*\}\}/gi, ctx.name2)
      for (const [k, v] of Object.entries(macros)) {
        out = out.replace(new RegExp(`\\{\\{\\s*${k}\\s*\\}\\}`, 'gi'), String(v))
      }
      return out
    },
    saveSettingsDebounced() {
      savedSettingsCount += 1
    },
    writeExtensionField() {
      savedCharWrites += 1
      return Promise.resolve()
    },
  }

  win.SillyTavern = {
    getContext: () => ctx,
  }
  win.triggerSlash = async (cmd) => {
    slashCalls.push(cmd)
    if (typeof slashHandler === 'function') {
      return await slashHandler(cmd)
    }
    return `ok:${cmd}`
  }

  return {
    dom,
    win,
    ctx,
    eventSource,
    slashCalls,
    getSavedSettingsCount: () => savedSettingsCount,
    getSavedCharWrites: () => savedCharWrites,
  }
}

async function loadEsmShimIntoWindow(win) {
  const src = await readFile(
    new URL('../tavern-plugin/src/client/st-compat/esm-shim.js', import.meta.url),
    'utf8'
  )
  const sandbox = { window: win, globalThis: win }
  vm.runInNewContext(`${src}\nwindow.installStEsmShim = installStEsmShim;\nwindow.rewriteStEsmImports = rewriteStEsmImports;`, sandbox)
  win.installStEsmShim(win)
  // Bind globalThis.__DSH_ST_ESM_SHIM__ for AsyncFunction evaluation in Node
  globalThis.__DSH_ST_ESM_SHIM__ = win.__DSH_ST_ESM_SHIM__
}

async function waitForCondition(predicate, message, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${message}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

test('external full plugin yield sentinel: silently yields when __XB_TASKS_FACADE__ is already occupied by non-mock', () => {
  const { win } = createMockEnv()
  const externalFacade = { list: () => ['external'], exec: () => 'ext' }
  const externalStScript = () => 'ext-script'
  win.__XB_TASKS_FACADE__ = true
  win.XBTasks = externalFacade
  win.STscript = externalStScript

  const handle = installLwbTasksRuntime(win)
  assert.equal(handle.installed, false)
  assert.equal(handle.yielded, true)
  assert.equal(win.XBTasks, externalFacade)
  assert.equal(win.STscript, externalStScript)
  assert.equal(win.__dshLwbTasksMock, undefined)
})

test('parseTaskCommands splits ordinary slash lines and <<taskjs>> blocks in execution order', () => {
  const segments = parseTaskCommands(`
    /echo step-1
    <<taskjs>>
    const a = 1;
    <</taskjs>>
    /echo step-2 | /pass
    <<TASKJS>>
    const b = 2;
    <</TASKJS>>
  `)
  assert.equal(segments.length, 4)
  assert.deepEqual(segments[0], { type: 'slash', command: '/echo step-1' })
  assert.equal(segments[1].type, 'taskjs')
  assert.match(segments[1].code, /const a = 1/)
  assert.deepEqual(segments[2], { type: 'slash', command: '/echo step-2 | /pass' })
  assert.equal(segments[3].type, 'taskjs')
  assert.match(segments[3].code, /const b = 2/)
})

test('XBTasks facade CRUD, scopes (global/character/preset), globals & window.top mirroring', async () => {
  const env = createMockEnv({
    globalTasks: [{ id: 'g1', name: 'GlobalTask', commands: '/echo global {{user}}', interval: 0, disabled: false }],
    characterTasks: [{ id: 'c1', name: 'CharTask', commands: '/echo char {{char}}', interval: 2, floorType: 'llm', disabled: false }],
    presetTasks: [{ id: 'p1', name: 'PresetTask', commands: '/echo preset', interval: 0, disabled: false }],
  })
  const fakeTop = {}
  const childWin = {
    top: fakeTop,
    SillyTavern: env.win.SillyTavern,
    triggerSlash: env.win.triggerSlash,
    setTimeout: env.win.setTimeout.bind(env.win),
    clearTimeout: env.win.clearTimeout.bind(env.win),
    setInterval: env.win.setInterval.bind(env.win),
    clearInterval: env.win.clearInterval.bind(env.win),
    AbortController: env.win.AbortController,
    CustomEvent: env.win.CustomEvent,
    dispatchEvent: () => true,
  }

  const rt = installLwbTasksRuntime(childWin)
  try {
    assert.equal(childWin.__XB_TASKS_FACADE__, true)
    assert.equal(childWin.__XB_TASKS_INITIALIZED__, true)
    assert.equal(childWin.XBTasks.__dshLwbMock, true)
    assert.equal(fakeTop.XBTasks, childWin.XBTasks)
    assert.equal(childWin.STscript, childWin.stscript)

    // Scope getters & list/dump/find
    assert.equal(childWin.XBTasks.global.length, 1)
    assert.equal(childWin.XBTasks.character.length, 1)
    assert.equal(childWin.XBTasks.preset.length, 1)
    assert.equal(childWin.XBTasks.list().length, 3)
    assert.equal(childWin.XBTasks.list('character').length, 1)

    const dumped = childWin.XBTasks.dump()
    assert.equal(dumped.global[0].name, 'GlobalTask')
    assert.equal(dumped.character[0].name, 'CharTask')
    assert.equal(dumped.preset[0].name, 'PresetTask')

    const foundCharTask = childWin.XBTasks.find('CharTask')
    assert.equal(foundCharTask.id, 'c1')
    assert.equal(foundCharTask.scope, 'character')
    assert.equal(foundCharTask.list, childWin.XBTasks.character)
    assert.equal(foundCharTask.index, 0)
    assert.equal(foundCharTask.task, childWin.XBTasks.character[0])
    assert.equal(foundCharTask.task.task, undefined)
    assert.doesNotThrow(() => JSON.stringify(foundCharTask), 'the envelope remains serializable')
    assert.equal(childWin.XBTasks.find('Missing'), null)

    // setCommands, setJS, setProps, setScheduledTaskInterval
    assert.equal(childWin.XBTasks.setCommands('GlobalTask', '/echo updated'), true)
    assert.equal(childWin.XBTasks.find('GlobalTask').commands, '/echo updated')
    assert.ok(env.getSavedSettingsCount() >= 1)

    assert.equal(childWin.XBTasks.setJS('CharTask', 'return await STscript("/echo js-run");'), true)
    assert.match(childWin.XBTasks.find('CharTask').commands, /<<taskjs>>/)
    assert.match(foundCharTask.commands, /<<taskjs>>/, 'legacy direct-field reads stay live through the envelope')
    assert.ok(env.getSavedCharWrites() >= 1)

    assert.equal(childWin.setScheduledTaskInterval('CharTask', 5), true)
    assert.equal(childWin.XBTasks.find('CharTask').interval, 5)

    // xbqte executes task by name
    const res = await childWin.xbqte('CharTask')
    assert.equal(res, 'ok:/echo js-run')
  } finally {
    rt.dispose()
    assert.equal(childWin.XBTasks, undefined)
    assert.equal(fakeTop.XBTasks, undefined)
  }
})

test('<<taskjs>> injects all 12 scope parameters, rewrites /script.js ESM imports, and auto-unwraps JSON in STscript', async () => {
  const env = createMockEnv({
    macros: { quest: 'dragon' },
    slashHandler: async (cmd) => {
      if (cmd === '/getvar stats') return '{"hp":100,"tags":["a","b"]}'
      if (cmd === '/getvar flag') return 'true'
      if (cmd === '/getvar count') return '42'
      if (cmd === '/getvar plain') return 'hello world'
      if (cmd.startsWith('/echo ')) return cmd.slice(6)
      return ''
    },
    characterTasks: [
      {
        id: 't-12',
        name: 'FullScopeTask',
        commands: `
          /echo pre-{{quest}}
          <<taskjs>>
          import { name2 } from '/script.js';
          const mod = await import('/script.js');
          const stats = await STscript('/getvar stats');
          const flag = await STscript('/getvar flag');
          const count = await STscript('/getvar count');
          const plain = await STscript('/getvar plain');
          const echoed = await STscript('/echo {{user}}-{{quest}}');

          let clickCount = 0;
          const btn = document.getElementById('btn');
          const onClick = () => { clickCount++; };
          addListener(btn, 'click', onClick);
          // Dedup same listener registration
          addListener(btn, 'click', onClick);
          btn.click();

          let timeoutFired = false;
          const tid = setTimeoutSafe(() => { timeoutFired = true; }, 5);
          clearTimeoutSafe(tid);

          let intervalTicks = 0;
          const iid = setIntervalSafe(() => { intervalTicks++; }, 5);
          clearIntervalSafe(iid);

          return {
            sameCtx: taskContext === ctx,
            taskName: taskContext.taskName,
            hasStableKey: typeof taskContext.stableKey === 'string' && taskContext.stableKey.length > 0,
            hasCodeSig: typeof taskContext.codeSig === 'string' && taskContext.codeSig.length > 0,
            hasLoggers: typeof ctx.log === 'function' && typeof ctx.warn === 'function' && typeof ctx.error === 'function',
            isNotStCtx: ctx.characters === undefined,
            importedName2: name2,
            dynamicName2: mod.name2,
            stats,
            flag,
            count,
            plain,
            echoed,
            clickCount,
            timeoutFired,
            intervalTicks,
            aborted: abortSignal.aborted,
            hasRemoveListener: typeof removeListener === 'function',
            hasAddFloorListener: typeof addFloorListener === 'function',
            hasOnCleanup: typeof onCleanup === 'function',
          };
          <</taskjs>>
        `,
      },
    ],
  })

  await loadEsmShimIntoWindow(env.win)
  // Expose document in globalThis for AsyncFunction body
  const prevDoc = globalThis.document
  globalThis.document = env.win.document

  const rt = installLwbTasksRuntime(env.win)
  try {
    const result = await env.win.XBTasks.exec('FullScopeTask')
    assert.equal(result.sameCtx, true)
    assert.equal(result.taskName, 'FullScopeTask')
    assert.equal(result.hasStableKey, true)
    assert.equal(result.hasCodeSig, true)
    assert.equal(result.hasLoggers, true)
    assert.equal(result.isNotStCtx, true)
    assert.equal(result.importedName2, 'Ruby')
    assert.equal(result.dynamicName2, 'Ruby')
    assert.deepEqual(result.stats, { hp: 100, tags: ['a', 'b'] })
    assert.equal(result.flag, true)
    assert.equal(result.count, 42)
    assert.equal(result.plain, 'hello world')
    assert.equal(result.echoed, 'Player-dragon')
    assert.equal(result.clickCount, 1)
    assert.equal(result.timeoutFired, false)
    assert.equal(result.intervalTicks, 0)
    assert.equal(result.aborted, false)
    assert.equal(result.hasRemoveListener, true)
    assert.equal(result.hasAddFloorListener, true)
    assert.equal(result.hasOnCleanup, true)
    assert.equal(env.slashCalls[0], '/echo pre-dragon')
  } finally {
    rt.dispose()
    globalThis.document = prevDoc
    delete globalThis.__DSH_ST_ESM_SHIM__
  }
})

test('ST_TAVERN_EVENTS floor counting (all/user/llm), interval, triggerTiming, addFloorListener & dedup', async () => {
  const floorEvents = []
  const firstLlmFloorEvents = []
  const scheduledRuns = []

  const env = createMockEnv({
    slashHandler: async (cmd) => {
      scheduledRuns.push(cmd)
      return cmd
    },
    characterTasks: [
      {
        id: 'auto-llm-2',
        name: 'Every2Llm',
        commands: '/echo llm-hit',
        triggerTiming: 'after_ai',
        interval: 2,
        floorType: 'llm',
        disabled: false,
      },
      {
        id: 'auto-user-1',
        name: 'EveryUser',
        commands: '/echo user-hit',
        triggerTiming: 'before_user',
        interval: 1,
        floorType: 'user',
        disabled: false,
      },
      {
        id: 'listener-host',
        name: 'FloorListenerHost',
        commands: `<<taskjs>>
          addFloorListener((info) => {
            globalThis.__testFloorEvents.push(info);
          }, { interval: 2, timing: 'after_ai', floorType: 'all' });
          addFloorListener((info) => {
            globalThis.__testFirstLlmFloorEvents.push(info);
          }, { interval: 1, timing: 'after_ai', floorType: 'llm' });
        <</taskjs>>`,
        triggerTiming: 'initialization',
        interval: 0,
        disabled: false,
      },
    ],
  })

  globalThis.__testFloorEvents = floorEvents
  globalThis.__testFirstLlmFloorEvents = firstLlmFloorEvents
  const rt = installLwbTasksRuntime(env.win)
  try {
    // Creation tasks run only after the host confirms CHAT_CREATED.
    env.eventSource.emit(ST_EVENTS.CHAT_CREATED)
    await new Promise((r) => setTimeout(r, 20))

    // Floor 1: user message -> user=1, llm=0, all=1
    env.ctx.chat.push({ is_user: true, mes: 'hi' })
    env.eventSource.emit(ST_EVENTS.USER_MESSAGE_RENDERED)
    await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(scheduledRuns, ['/echo user-hit'])
    assert.equal(floorEvents.length, 0)

    // Floor 2: AI message -> user=1, llm=1, all=2
    // Emit BOTH MESSAGE_RECEIVED and CHARACTER_MESSAGE_RENDERED to verify dedup!
    env.ctx.chat.push({ is_user: false, mes: 'hello' })
    env.eventSource.emit(ST_EVENTS.MESSAGE_RECEIVED)
    env.eventSource.emit(ST_EVENTS.CHARACTER_MESSAGE_RENDERED)
    await new Promise((r) => setTimeout(r, 10))
    assert.equal(floorEvents.length, 1, 'addFloorListener fires once on all=2 (deduped across MESSAGE_RECEIVED + CHARACTER_MESSAGE_RENDERED)')
    assert.deepEqual(floorEvents[0], {
      timing: 'after_ai',
      floors: { all: 2, user: 1, llm: 1 },
      currentFloor: 1,
      interval: 2,
      floorType: 'all',
    })
    assert.equal(firstLlmFloorEvents.length, 1)
    assert.equal(firstLlmFloorEvents[0].currentFloor, 0, 'the first counted floor uses the native 0-based index')
    assert.deepEqual(firstLlmFloorEvents[0].floors, { all: 2, user: 1, llm: 1 })
    assert.deepEqual(scheduledRuns, ['/echo user-hit'], 'Every2Llm should not fire at llm=1')

    // Floor 3: user message -> user=2, llm=1, all=3
    env.ctx.chat.push({ is_user: true, mes: 'next' })
    env.eventSource.emit(ST_EVENTS.USER_MESSAGE_RENDERED)
    await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(scheduledRuns, ['/echo user-hit', '/echo user-hit'])

    // Floor 4: AI message -> user=2, llm=2, all=4 (triggers both Every2Llm and addFloorListener)
    env.ctx.chat.push({ is_user: false, mes: 'reply 2' })
    env.eventSource.emit(ST_EVENTS.MESSAGE_RECEIVED)
    env.eventSource.emit(ST_EVENTS.CHARACTER_MESSAGE_RENDERED)
    await new Promise((r) => setTimeout(r, 10))
    assert.deepEqual(scheduledRuns, ['/echo user-hit', '/echo user-hit', '/echo llm-hit'])
    assert.equal(floorEvents.length, 2)
    assert.equal(floorEvents[1].currentFloor, 3)
    assert.equal(firstLlmFloorEvents.length, 2)
    assert.equal(firstLlmFloorEvents[1].currentFloor, 1)
  } finally {
    rt.dispose()
    delete globalThis.__testFloorEvents
    delete globalThis.__testFirstLlmFloorEvents
  }
})

for (const timing of ['chat_changed', 'chat_id_changed']) {
  test(`${timing} tasks ignore install/floor triggers and restart only on a real chat switch`, async () => {
    const lifecycle = { seq: 0, runs: [], cleanups: [], listeners: [] }
    globalThis.__lwbChatLifecycleTest = lifecycle
    const env = createMockEnv({
      chat: [{ is_user: true, mes: 'seed' }],
      characterTasks: [
        {
          id: `lifecycle-${timing}`,
          name: `Lifecycle-${timing}`,
          triggerTiming: timing,
          interval: 1,
          buttonActivated: false,
          commands: `<<taskjs>>
            const state = globalThis.__lwbChatLifecycleTest;
            const runId = ++state.seq;
            state.runs.push(runId);
            onCleanup(() => state.cleanups.push(runId));
            addFloorListener((info) => {
              state.listeners.push({
                runId,
                currentFloor: info.currentFloor,
                timing: info.timing,
              });
            }, { interval: 1, timing: 'after_ai', floorType: 'all' });
          <</taskjs>>`,
        },
      ],
    })
    const rt = installLwbTasksRuntime(env.win)
    try {
      await new Promise((resolve) => setTimeout(resolve, 20))
      assert.deepEqual(lifecycle.runs, [], 'install must not run chat lifecycle tasks')

      env.ctx.chatId = 'chat-a'
      env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
      await waitForCondition(() => lifecycle.runs.length === 1, `${timing} task on CHAT_CHANGED`)
      assert.deepEqual(lifecycle.runs, [1])

      env.ctx.chat.push({ is_user: false, mes: 'first reply' })
      env.eventSource.emit(ST_EVENTS.MESSAGE_RECEIVED)
      await waitForCondition(() => lifecycle.listeners.length === 1, `${timing} floor listener`)
      assert.deepEqual(lifecycle.listeners[0], { runId: 1, currentFloor: 1, timing: 'after_ai' })
      assert.deepEqual(lifecycle.runs, [1], 'floor event must not rerun the task body')

      // Repeating CHAT_CHANGED for the same chat (for example MVU retry or
      // another readiness signal) must not dispose listeners or rerun tasks.
      env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
      await new Promise((resolve) => setTimeout(resolve, 40))
      assert.deepEqual(lifecycle.cleanups, [])
      assert.deepEqual(lifecycle.runs, [1])

      env.ctx.chatId = 'chat-b'
      env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
      await waitForCondition(() => lifecycle.runs.length === 2, `${timing} task restart on CHAT_CHANGED`)
      assert.deepEqual(lifecycle.cleanups, [1], 'old instance must be cleaned before restarting')
      assert.deepEqual(lifecycle.runs, [1, 2])

      env.ctx.chat.push({ is_user: false, mes: 'second reply' })
      env.eventSource.emit(ST_EVENTS.MESSAGE_RECEIVED)
      await waitForCondition(() => lifecycle.listeners.length === 2, `${timing} restarted floor listener`)
      assert.deepEqual(lifecycle.listeners[1], { runId: 2, currentFloor: 2, timing: 'after_ai' })
      assert.equal(lifecycle.listeners.some((entry) => entry.runId === 1 && entry.currentFloor === 2), false)
      assert.deepEqual(lifecycle.runs, [1, 2], 'floor event must still not rerun the restarted task body')

      // Returning to the original chat is a new visit and runs its switch task again.
      env.ctx.chatId = 'chat-a'
      env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
      await waitForCondition(() => lifecycle.runs.length === 3, `${timing} task on returning to chat a`)
      assert.deepEqual(lifecycle.cleanups, [1, 2])
      assert.deepEqual(lifecycle.runs, [1, 2, 3])
    } finally {
      rt.dispose()
      delete globalThis.__lwbChatLifecycleTest
    }
  })
}

test('chat lifecycle triggers are mutually exclusive and deduplicated per chat activation', async () => {
  const lifecycle = { logs: [] }
  globalThis.__lwbChatCreatedTest = lifecycle
  const pushLog = (label) => `globalThis.__lwbChatCreatedTest.logs.push('${label}');`
  const env = createMockEnv({
    chat: [{ is_user: false, mes: 'seed' }],
    characterTasks: [
      {
        id: 'initialization',
        name: 'InitializationTask',
        triggerTiming: 'initialization',
        interval: 1,
        commands: `<<taskjs>>${pushLog('initialization')}<</taskjs>>`,
      },
      {
        id: 'chat-changed',
        name: 'ChatChangedTask',
        triggerTiming: 'chat_changed',
        interval: 1,
        commands: `<<taskjs>>${pushLog('chat_changed')}<</taskjs>>`,
      },
      {
        id: 'chat-created',
        name: 'ChatCreatedTask',
        triggerTiming: 'chat_created',
        interval: 1,
        commands: `<<taskjs>>${pushLog('chat_created')}<</taskjs>>`,
      },
      {
        id: 'after-ai',
        name: 'AfterAiTask',
        triggerTiming: 'after_ai',
        interval: 1,
        commands: `<<taskjs>>${pushLog('after_ai')}<</taskjs>>`,
      },
    ],
  })
  const rt = installLwbTasksRuntime(env.win)
  try {
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(lifecycle.logs, [], 'install must not start creation tasks')

    await rt.runInitializationTasks()
    assert.deepEqual(lifecycle.logs, ['initialization'])
    lifecycle.logs.length = 0

    env.ctx.chatId = 'chat-a'
    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await waitForCondition(() => lifecycle.logs.length === 1, 'CHAT_CHANGED task')
    assert.deepEqual(lifecycle.logs, ['chat_changed'])
    lifecycle.logs.length = 0

    env.eventSource.emit(ST_EVENTS.CHAT_CREATED)
    await waitForCondition(() => lifecycle.logs.includes('chat_created'), 'CHAT_CREATED tasks')
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(lifecycle.logs, ['initialization', 'chat_created'])
    lifecycle.logs.length = 0

    env.eventSource.emit(ST_EVENTS.CHAT_CREATED)
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.deepEqual(lifecycle.logs, [], 'duplicate CHAT_CREATED must not rerun creation tasks')

    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await new Promise((resolve) => setTimeout(resolve, 40))
    assert.deepEqual(lifecycle.logs, [], 'duplicate CHAT_CHANGED must not rerun switch tasks')

    env.ctx.chatId = 'chat-b'
    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await waitForCondition(() => lifecycle.logs.length === 1, 'CHAT_CHANGED tasks on real switch')
    assert.deepEqual(lifecycle.logs, ['chat_changed'])
    lifecycle.logs.length = 0

    env.eventSource.emit(ST_EVENTS.CHAT_CREATED)
    await waitForCondition(() => lifecycle.logs.includes('chat_created'), 'CHAT_CREATED tasks on second chat')
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(lifecycle.logs, ['initialization', 'chat_created'])
    lifecycle.logs.length = 0

    env.ctx.chat.push({ is_user: false, mes: 'reply' })
    env.eventSource.emit(ST_EVENTS.MESSAGE_RECEIVED)
    await waitForCondition(() => lifecycle.logs.includes('after_ai'), 'after_ai task on MESSAGE_RECEIVED')
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(lifecycle.logs, ['after_ai'])
  } finally {
    rt.dispose()
    delete globalThis.__lwbChatCreatedTest
  }
})

test('single-instance replacement, reentrancy lock, abortSignal guard, onCleanup & CHAT_CHANGED auto cleanup', async () => {
  const log = []
  const cleanedEvents = []

  const env = createMockEnv({
    slashHandler: async (cmd) => {
      log.push(`slash:${cmd}`)
      return cmd
    },
    characterTasks: [
      {
        id: 'singleton',
        name: 'SingletonTask',
        commands: `<<taskjs>>
          const runId = ++globalThis.__singletonSeq;
          globalThis.__singletonLog.push('start:' + runId);
          const btn = globalThis.__singletonBtn;
          addListener(btn, 'click', () => globalThis.__singletonLog.push('click:' + runId));
          setIntervalSafe(() => globalThis.__singletonLog.push('tick:' + runId), 15);
          onCleanup(async ({ STscript: cleanScript }) => {
            globalThis.__singletonLog.push('cleanup:' + runId + ':aborted=' + abortSignal.aborted);
            await cleanScript('/echo teardown-' + runId);
          });
          globalThis.__lastAbortableStScript = STscript;
          globalThis.__lastSetTimeoutSafe = setTimeoutSafe;
        <</taskjs>>`,
      },
      {
        id: 'reentrant',
        name: 'ReentrantTask',
        commands: `<<taskjs>>
          globalThis.__reentrantCount = (globalThis.__reentrantCount || 0) + 1;
          await globalThis.__winForTest.XBTasks.exec('ReentrantTask');
        <</taskjs>>`,
      },
    ],
  })

  env.win.addEventListener('xiaobaix-task-cleaned', (ev) => {
    cleanedEvents.push(ev.detail)
  })

  globalThis.__singletonSeq = 0
  globalThis.__singletonLog = log
  globalThis.__singletonBtn = env.win.document.getElementById('btn')
  globalThis.__reentrantCount = 0
  globalThis.__winForTest = env.win

  const rt = installLwbTasksRuntime(env.win)
  try {
    // 1. Reentrancy lock prevents recursive re-entry
    await env.win.XBTasks.exec('ReentrantTask')
    assert.equal(globalThis.__reentrantCount, 1)

    // 2. Start first instance of SingletonTask
    await env.win.XBTasks.exec('SingletonTask')
    const firstStScript = globalThis.__lastAbortableStScript
    const firstSetTimeout = globalThis.__lastSetTimeoutSafe
    env.win.document.getElementById('btn').click()
    assert.deepEqual(log, ['start:1', 'click:1'])

    // 3. Re-running SingletonTask replaces instance #1 (aborts + removes listener + runs onCleanup with unguarded STscript)
    await env.win.XBTasks.exec('SingletonTask')
    await new Promise((r) => setTimeout(r, 10))
    assert.ok(log.includes('cleanup:1:aborted=true'))
    assert.ok(log.includes('slash:/echo teardown-1'))
    assert.equal(firstSetTimeout(() => {}, 10), null, 'setTimeoutSafe returns null after abort')
    await assert.rejects(() => firstStScript('/echo should-fail'), { name: 'AbortError' })

    // Only instance #2 listener should remain attached
    env.win.document.getElementById('btn').click()
    assert.equal(log.filter((x) => x === 'click:1').length, 1)
    assert.equal(log.filter((x) => x === 'click:2').length, 1)

    // 4. CHAT_CHANGED aborts & cleans up instance #2
    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await new Promise((r) => setTimeout(r, 25))
    assert.ok(log.includes('cleanup:2:aborted=true'))
    assert.ok(log.includes('slash:/echo teardown-2'))
    assert.ok(cleanedEvents.length >= 2)
    assert.equal(cleanedEvents[0].taskName, 'SingletonTask')

    // After CHAT_CHANGED, clicking button triggers no listeners
    const beforeClick = log.length
    env.win.document.getElementById('btn').click()
    assert.equal(log.length, beforeClick)
  } finally {
    rt.dispose()
    delete globalThis.__singletonSeq
    delete globalThis.__singletonLog
    delete globalThis.__singletonBtn
    delete globalThis.__lastAbortableStScript
    delete globalThis.__lastSetTimeoutSafe
    delete globalThis.__reentrantCount
    delete globalThis.__winForTest
  }
})

test('getButtonActivatedTasks returns enabled button tasks and executes them on run()', async () => {
  const buttonSnapshots = []
  const env = createMockEnv({
    globalTasks: [
      { id: 'gb1', name: 'QuickGlobal', commands: '/echo quick-global', buttonActivated: true, disabled: false },
    ],
    characterTasks: [
      { id: 'cb1', name: 'OpenMenu', commands: '/echo open-menu', buttonActivated: true, disabled: false },
      { id: 'cb2', name: 'DisabledBtn', commands: '/echo nope', buttonActivated: true, disabled: true },
      { id: 'cb3', name: 'NormalTask', commands: '/echo normal', buttonActivated: false, disabled: false },
    ],
  })

  const rt = installLwbTasksRuntime(env.win, {
    onButtonsChange: (buttons) => buttonSnapshots.push(buttons.map((b) => b.name)),
  })
  try {
    const buttons = getButtonActivatedTasks(env.win)
    assert.deepEqual(buttons.map((b) => b.name), ['QuickGlobal', 'OpenMenu'])
    assert.equal(buttons[0].scriptId, '__lwb_task__')
    assert.equal(buttons[1].scope, 'character')

    const runResult = await buttons[1].run()
    assert.equal(runResult, 'ok:/echo open-menu')

    // Toggling buttonActivated via setProps notifies onButtonsChange
    env.win.XBTasks.setProps('NormalTask', { buttonActivated: true })
    assert.deepEqual(buttonSnapshots[buttonSnapshots.length - 1], ['QuickGlobal', 'OpenMenu', 'NormalTask'])
  } finally {
    rt.dispose()
  }
})

test('hasTavernScriptRuntime recognizes xiaobaix-tasks, xiaobaix-template, and lwb-state3', () => {
  const baseChat = { cardPath: 'cards/ruby.json', mode: 'story' }

  // Plain card without MVU, helper scripts, or LWB extensions
  assert.equal(hasTavernScriptRuntime(baseChat, []), false)

  // xiaobaix-tasks on cardDefinitionSnapshot
  assert.equal(
    hasTavernScriptRuntime({
      ...baseChat,
      cardDefinitionSnapshot: {
        extensions: {
          'xiaobaix-tasks': { tasks: [{ name: 'T1', commands: '/echo hi', disabled: false }] },
        },
      },
    }, []),
    true
  )

  // xiaobaix-tasks where all tasks are disabled -> false
  assert.equal(
    hasTavernScriptRuntime({
      ...baseChat,
      cardDefinitionSnapshot: {
        extensions: {
          'xiaobaix-tasks': { tasks: [{ name: 'T1', commands: '/echo hi', disabled: true }] },
        },
      },
    }, []),
    false
  )

  // xiaobaix-template enabled vs disabled
  assert.equal(
    hasTavernScriptRuntime({
      ...baseChat,
      cardDefinitionSnapshot: {
        data: {
          extensions: {
            'xiaobaix-template': { enabled: true, html: '<div>[[hp]]</div>' },
          },
        },
      },
    }, []),
    true
  )
  assert.equal(
    hasTavernScriptRuntime({
      ...baseChat,
      cardDefinitionSnapshot: {
        data: {
          extensions: {
            'xiaobaix-template': { enabled: false, html: '<div>[[hp]]</div>' },
          },
        },
      },
    }, []),
    false
  )

  // lwb-state3 via cardExtensions 3rd arg & otherExtensions projection
  assert.equal(
    hasTavernScriptRuntime(baseChat, [], {
      otherExtensions: [
        { name: 'lwb-state3', text: JSON.stringify({ format: 1, schema: { hp: 'number' } }) },
      ],
    }),
    true
  )
  assert.equal(
    hasLwbCardExtensions({
      'lwb-state3': { format: 1, enabled: false, schema: {} },
    }),
    false
  )
})

test('runtime listens to chat events only once an enabled task exists', () => {
  const env = createMockEnv({ characterTasks: [{ id: 'off', name: 'Off', commands: '/echo off', disabled: true }] })
  const rt = installLwbTasksRuntime(env.win)
  try {
    assert.deepEqual(env.eventSource.eventNames(), [], 'cards without enabled tasks keep chat events out of the sandbox')
    env.win.XBTasks.setCommands('Later', '/echo later', { create: true })
    for (const name of Object.values(ST_EVENTS)) assert.equal(env.eventSource.listenerCount(name), 1, name)
    env.win.XBTasks.setCommands('Another', '/echo again', { create: true })
    assert.equal(env.eventSource.listenerCount(ST_EVENTS.CHAT_CHANGED), 1, 'subscriptions are not duplicated')
  } finally {
    rt.dispose()
  }
  assert.deepEqual(env.eventSource.eventNames(), [])
})

test('P0-1: mirrorToTop: false neither overwrites nor deletes window.top.XBTasks and withOwner scopes subscriptions', () => {
  const topWin = {}
  const mainXBTasks = { __mainSession: true, list: () => [] }
  topWin.XBTasks = mainXBTasks

  const ownerLog = []
  const env = createMockEnv({
    characterTasks: [{ id: 't1', name: 'PreviewTask', commands: '/echo preview', disabled: false }],
  })
  const childWin = Object.assign(Object.create(null), {
    document: env.win.document,
    SillyTavern: env.win.SillyTavern,
    triggerSlash: env.win.triggerSlash,
    Event: env.win.Event,
    CustomEvent: env.win.CustomEvent,
    dispatchEvent: env.win.dispatchEvent.bind(env.win),
    top: topWin,
  })

  let activeOwner = 'script-0'
  const subscribedOwners = []
  const unsubscribedOwners = []
  const origOn = env.eventSource.on.bind(env.eventSource)
  const origOff = env.eventSource.removeListener.bind(env.eventSource)
  env.eventSource.on = (name, handler) => {
    subscribedOwners.push({ name, owner: activeOwner })
    return origOn(name, handler)
  }
  env.eventSource.removeListener = (name, handler) => {
    unsubscribedOwners.push({ name, owner: activeOwner })
    return origOff(name, handler)
  }

  const rt = installLwbTasksRuntime(childWin, {
    mirrorToTop: false,
    runInitOnInstall: false,
    withOwner(fn) {
      const prev = activeOwner
      activeOwner = '__lwb_task__'
      ownerLog.push('enter')
      try { return fn() }
      finally { activeOwner = prev; ownerLog.push('exit') }
    },
  })

  try {
    assert.equal(topWin.XBTasks, mainXBTasks, 'preview sandbox must not overwrite window.top.XBTasks')
    assert.ok(childWin.XBTasks && childWin.XBTasks !== mainXBTasks, 'sandbox still mounts its own XBTasks')
    assert.ok(subscribedOwners.length > 0)
    assert.ok(subscribedOwners.every((s) => s.owner === '__lwb_task__'), 'all task subscriptions run under __lwb_task__ owner')
  } finally {
    rt.dispose()
  }

  assert.equal(topWin.XBTasks, mainXBTasks, 'disposing preview sandbox must not delete window.top.XBTasks')
  assert.ok(unsubscribedOwners.length > 0)
  assert.ok(unsubscribedOwners.every((s) => s.owner === '__lwb_task__'), 'dispose unsubscribes under __lwb_task__ owner')
})

test('trigger aliases init and character_init follow CHAT_CREATED without floor/install runs', async () => {
  globalThis.__lwbAliasLifecycle = []
  const env = createMockEnv({
    chat: [{ is_user: true, mes: 'seed' }],
    characterTasks: [
      { id: 'alias-init', name: 'AliasInit', triggerTiming: 'init', interval: 1, commands: `<<taskjs>>globalThis.__lwbAliasLifecycle.push('init')<</taskjs>>` },
      { id: 'alias-character', name: 'AliasCharacter', triggerTiming: 'character_init', interval: 1, commands: `<<taskjs>>globalThis.__lwbAliasLifecycle.push('character_init')<</taskjs>>` },
      { id: 'alias-changed', name: 'AliasChanged', triggerTiming: 'chat_id_changed', interval: 1, commands: `<<taskjs>>globalThis.__lwbAliasLifecycle.push('chat_id_changed')<</taskjs>>` },
    ],
  })
  const rt = installLwbTasksRuntime(env.win)
  try {
    env.ctx.chatId = 'alias-chat'
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual(globalThis.__lwbAliasLifecycle, [])
    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await waitForCondition(() => globalThis.__lwbAliasLifecycle.includes('chat_id_changed'), 'chat_id_changed alias')
    await new Promise(resolve => setTimeout(resolve, 15))
    assert.deepEqual(globalThis.__lwbAliasLifecycle, ['chat_id_changed'])
    globalThis.__lwbAliasLifecycle.length = 0
    env.eventSource.emit(ST_EVENTS.CHAT_CREATED)
    await waitForCondition(() => globalThis.__lwbAliasLifecycle.includes('character_init'), 'character_init alias')
    await new Promise(resolve => setTimeout(resolve, 15))
    assert.deepEqual(globalThis.__lwbAliasLifecycle.sort(), ['character_init', 'init'])
  } finally {
    rt.dispose()
    delete globalThis.__lwbAliasLifecycle
  }
})

test('a real chat switch aborts remaining lifecycle tasks from the old activation', async () => {
  let releaseOldTask
  const oldTask = new Promise(resolve => { releaseOldTask = resolve })
  globalThis.__lwbCancelLifecycle = []
  globalThis.__lwbCancelLifecycleBarrier = oldTask
  const env = createMockEnv({
    chat: [{ is_user: false, mes: 'seed' }],
    characterTasks: [
      { id: 'slow-created', name: 'SlowCreated', triggerTiming: 'chat_created', interval: 1,
        commands: `<<taskjs>>
          globalThis.__lwbCancelLifecycle.push('old-start');
          await globalThis.__lwbCancelLifecycleBarrier;
          globalThis.__lwbCancelLifecycle.push('old-end');
        <</taskjs>>` },
      { id: 'next-created', name: 'NextCreated', triggerTiming: 'chat_created', interval: 1,
        commands: `<<taskjs>>globalThis.__lwbCancelLifecycle.push('old-next')<</taskjs>>` },
      { id: 'switched', name: 'Switched', triggerTiming: 'chat_changed', interval: 1,
        commands: `<<taskjs>>globalThis.__lwbCancelLifecycle.push('new-switch')<</taskjs>>` },
    ],
  })
  const rt = installLwbTasksRuntime(env.win)
  try {
    env.ctx.chatId = 'chat-a'
    env.eventSource.emit(ST_EVENTS.CHAT_CREATED)
    await waitForCondition(() => globalThis.__lwbCancelLifecycle.includes('old-start'), 'old slow task start')
    env.ctx.chatId = 'chat-b'
    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await waitForCondition(() => globalThis.__lwbCancelLifecycle.includes('new-switch'), 'new chat switch task')
    assert.equal(globalThis.__lwbCancelLifecycle.includes("old-end"), false, "the new epoch starts before the old task settles")
    releaseOldTask()
    await waitForCondition(() => globalThis.__lwbCancelLifecycle.includes("old-end"), "released old task")
    assert.equal(globalThis.__lwbCancelLifecycle.includes('old-next'), false, 'old activation must not launch its next task')
    assert.equal(globalThis.__lwbCancelLifecycle.filter(value => value === 'new-switch').length, 1)
  } finally {
    rt.dispose()
    releaseOldTask()
    delete globalThis.__lwbCancelLifecycleBarrier
    delete globalThis.__lwbCancelLifecycle
  }
})

test('an explicit retained-session reactivation reruns chat_changed for the same chat id', async () => {
  globalThis.__lwbChatReactivation = { runs: 0, cleanups: 0 }
  const env = createMockEnv({
    chat: [{ is_user: false, mes: 'seed' }],
    characterTasks: [
      {
        id: 'reactivate-chat',
        name: 'ReactivateChat',
        triggerTiming: 'chat_changed',
        interval: 1,
        commands: `<<taskjs>>
          const state = globalThis.__lwbChatReactivation;
          const run = ++state.runs;
          onCleanup(() => state.cleanups += 1);
        <</taskjs>>`,
      },
    ],
  })
  const rt = installLwbTasksRuntime(env.win)
  try {
    env.ctx.chatId = 'chat-a'
    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await waitForCondition(() => globalThis.__lwbChatReactivation.runs === 1, 'initial chat_changed')

    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(globalThis.__lwbChatReactivation.runs, 1, 'a plain duplicate CHAT_CHANGED must stay deduplicated')

    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED, 'chat-a', 1)
    await waitForCondition(() => globalThis.__lwbChatReactivation.runs === 2, 'explicit reactivation')
    assert.equal(globalThis.__lwbChatReactivation.cleanups, 1, 'reactivation must dispose the old instance')

    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED, 'chat-a', 1)

    env.eventSource.emit(ST_EVENTS.CHAT_CHANGED)
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(globalThis.__lwbChatReactivation.runs, 2, 'the reannouncement is once per reactivation')
  } finally {
    rt.dispose()
    delete globalThis.__lwbChatReactivation
  }
})
