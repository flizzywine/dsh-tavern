import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import vm from './fixtures/client-vm.mjs'
import { parse } from '../tavern-plugin/lib/domain/lazy-acorn.js'
import {
  hasEnabledHelperScripts,
  isHostOwnedMvu,
  projectTavernHelperScripts,
  stripHostOwnedMvuImports
} from '../tavern-plugin/lib/domain/tavern-helper-scripts.js'
import { createTavernRemoteAssetPinStore } from '../tavern-plugin/lib/domain/tavern-remote-assets.js'
import { createMvuSettlementTransactions } from '../tavern-plugin/lib/domain/mvu-settlement-transactions.js'

const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
function loadClientExports() {
  let descriptor
  const sandbox = { window: { __ModuleLoader__: { load(value) { descriptor = value } } }, console }
  vm.runInNewContext(clientSource, sandbox)
  return descriptor.factory(function () { return {} })
}

test('pure MVU core loader scripts are still skipped by isHostOwnedMvu and projectTavernHelperScripts', () => {
  const scripts = [
    {
      id: 'mvu-loader',
      name: '变量框架',
      type: 'script',
      enabled: true,
      content: "// load mvu\nimport 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate/artifact/bundle.js';\n"
    },
    {
      id: 'mvu-dynamic-loader',
      name: '动态加载变量框架',
      type: 'script',
      enabled: true,
      content: "await import('https://cdn.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@latest/artifact/bundle.js');"
    },
    {
      id: 'mvu-offline',
      name: '自定义离线变量框架',
      type: 'script',
      enabled: true,
      content: "import 'https://testingcf.jsdelivr.net/gh/NLKASHEI/MVU-offline@v1.0.1/mvu_bundle_full.js'"
    },
    {
      id: 'mvu-inlined',
      name: 'MVU',
      type: 'script',
      enabled: true,
      content: '(() => { globalThis.__inlinedMvu = true })()'
    }
  ]

  for (const script of scripts) {
    assert.equal(isHostOwnedMvu(script), true, `expected ${script.id} to be treated as host-owned MVU`)
  }
  assert.equal(hasEnabledHelperScripts(scripts), false)

  const projected = projectTavernHelperScripts(scripts, {})
  assert.equal(projected.scripts.length, 0)
  assert.equal(projected.diagnostics.length, scripts.length)
  for (const diag of projected.diagnostics) {
    assert.equal(diag.status, 'host-owned')
  }
})

test('mixed MagVarUpdate bundle + registerMvuSchema companion script is preserved with bundle import stripped and valid syntax', () => {
  const mixedScript = {
    id: 'zod-schema-companion',
    name: 'ZOD-Re黑堕航线正式版V1.3.2',
    type: 'script',
    enabled: true,
    content: [
      "import 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate/artifact/bundle.js';",
      "import { registerMvuSchema } from 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate/artifact/mvu_zod.js';",
      'const Schema = z.object({ gold: z.number().default(100) });',
      '$(() => { registerMvuSchema(Schema); });'
    ].join('\n')
  }

  assert.equal(isHostOwnedMvu(mixedScript), false)
  assert.equal(hasEnabledHelperScripts([mixedScript]), true)

  const stripped = stripHostOwnedMvuImports(mixedScript.content)
  assert.equal(stripped.stripped, true)
  assert.equal(stripped.pureMvuLoader, false)
  assert.doesNotMatch(stripped.content, /artifact\/bundle\.js/)
  assert.match(stripped.content, /artifact\/mvu_zod\.js/)
  assert.match(stripped.content, /registerMvuSchema\(Schema\)/)
  // Line count stays identical so stack traces / sourcemaps remain aligned.
  assert.equal(stripped.content.split('\n').length, mixedScript.content.split('\n').length)
  assert.doesNotThrow(() => parse(stripped.content, { ecmaVersion: 'latest', sourceType: 'module' }))

  const projected = projectTavernHelperScripts([mixedScript], {})
  assert.equal(projected.scripts.length, 1)
  assert.equal(projected.scripts[0].id, 'zod-schema-companion')
  assert.doesNotMatch(projected.scripts[0].content, /artifact\/bundle\.js/)
  assert.match(projected.scripts[0].content, /\/api\/dsh-tavern\/static-assets\?url=.*mvu_zod\.js/)
  assert.match(projected.scripts[0].content, /registerMvuSchema\(Schema\)/)
  assert.doesNotThrow(() => parse(projected.scripts[0].content, { ecmaVersion: 'latest', sourceType: 'module' }))
  assert.equal(projected.diagnostics.length, 1)
  assert.equal(projected.diagnostics[0].status, 'host-owned-import-stripped')
})

test('tavernRemoteAssets.pinExtensions skips fetching MagVarUpdate bundle.js while pinning companion mvu_zod.js', async () => {
  const fetched = []
  const store = createTavernRemoteAssetPinStore({
    fetch: async url => {
      fetched.push(String(url))
      if (String(url).startsWith('https://api.github.com/')) {
        return { ok: true, json: async () => ({ sha: '0123456789abcdef0123456789abcdef01234567' }) }
      }
      if (String(url).includes('mvu_zod.js')) {
        return {
          ok: true,
          headers: { get: () => 'text/javascript' },
          text: async () => 'export function registerMvuSchema(s) { globalThis.__schema = s }'
        }
      }
      throw new Error('Unexpected fetch: ' + url)
    }
  })

  const helperScripts = [
    {
      id: 'pure-mvu',
      name: 'MVU',
      type: 'script',
      enabled: true,
      content: "import 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate/artifact/bundle.js';"
    },
    {
      id: 'mixed-zod',
      name: 'ZOD-Schema',
      type: 'script',
      enabled: true,
      content: [
        "import 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate/artifact/bundle.js';",
        "import { registerMvuSchema } from 'https://testingcf.jsdelivr.net/gh/example/mvu-zod@1.0.0/mvu_zod.js';",
        'registerMvuSchema({});'
      ].join('\n')
    }
  ]

  const pinned = await store.pinExtensions({ helperScripts })
  assert.deepEqual(pinned.diagnostics, [])
  assert.equal(fetched.some(url => url.includes('MagVarUpdate') || url.includes('bundle.js')), false)
  assert.equal(fetched.some(url => url.includes('mvu_zod.js')), true)

  const mixedPinned = pinned.helperScripts.find(script => script.id === 'mixed-zod')
  assert.equal(mixedPinned.enabled, true)
  assert.doesNotMatch(mixedPinned.content, /artifact\/bundle\.js/)
  assert.match(mixedPinned.content, /\/api\/dsh-tavern\/remote-assets\/[a-f0-9]{64}\/mvu_zod\.js/)

  const projected = projectTavernHelperScripts(pinned.helperScripts, {})
  assert.deepEqual(projected.scripts.map(script => script.id), ['mixed-zod'])
  assert.doesNotMatch(projected.scripts[0].content, /artifact\/bundle\.js/)
  assert.match(projected.scripts[0].content, /registerMvuSchema\(\{\}\)/)
})

test('0-diff validation-rejected diagnostic records sandbox warnings and transaction mutations count with bounded size', async () => {
  const recorded = []
  const chat = {
    id: 'chat-1',
    sessionId: 'session-1',
    tavernHelperLifecycleRevision: 1,
    mvu: { enabled: true },
    messages: [
      {
        id: 'm0',
        role: 'assistant',
        text: 'story',
        sourceText: 'story',
        swipeId: 0,
        swipes: ['story'],
        variables: [{ stat_data: { time: '14:20' }, schema: { type: 'object' } }]
      }
    ]
  }

  let transactions
  transactions = createMvuSettlementTransactions({
    resolveChat: async () => chat,
    diagnostics: {
      record: async (sessionId, entry) => { recorded.push({ sessionId, ...entry }) }
    },
    context: async (_sessionId, draft) => ({
      chatId: draft.id,
      messages: draft.messages.map((row, index) => ({
        message_id: index,
        swipe_id: row.swipeId || 0,
        message: row.text,
        swipes: row.swipes.slice(),
        variables: row.variables?.[row.swipeId || 0] || {}
      }))
    }),
    readGlobalVariables: async () => ({}),
    scriptDispatch: {
      status: () => ({ ready: true, busy: false }),
      dispatch: async (sessionId, _name, _args, _ctx, options) => {
        // Simulate MVU core performing 2 transactional writes without changing stat_data (0 diff).
        await transactions.result(sessionId, { type: 'message', message_id: 0 }, false, options.eventId)
        await transactions.result(sessionId, { type: 'message', message_id: 0 }, false, options.eventId)
        const diagnostics = [
          { kind: 'dispatch', name: 'MESSAGE_RECEIVED', ready: true, subscribed: true },
          {
            kind: 'console',
            level: 'warn',
            scriptId: '__dsh_official_mvu__',
            message: 'MVU outError: JSONPatch path /stat_data/time rejected by schema',
            hugeExtra: 'x'.repeat(20000)
          },
          ...Array.from({ length: 20 }, (_, i) => ({
            kind: 'console',
            level: 'warn',
            scriptId: '__dsh_official_mvu__',
            message: `warning-${i}: ` + 'a'.repeat(800)
          }))
        ]
        return { handled: true, diagnostics }
      }
    }
  })

  const result = await transactions.settle({
    sessionId: 'session-1',
    diagnosticId: 'op-1:attempt-1',
    operationId: 'op-1',
    expectedLifecycleRevision: 1,
    messageId: 0,
    swipeId: 0,
    storyText: 'story',
    command: '<UpdateVariable><JSONPatch>[{"op":"replace","path":"/stat_data/time","value":"14:45"}]</JSONPatch></UpdateVariable>',
    validate: async ({ before, after }) => ({
      changes: [],
      sideEffects: [],
      failures: [{ rule: 'no-effect', path: '/stat_data/time', before, after }]
    })
  })

  assert.equal(result.updated, false)
  assert.equal(result.rejected, true)

  const rejectedRecord = recorded.find(entry => entry.stage === 'validation-rejected')
  assert.ok(rejectedRecord, 'expected a validation-rejected diagnostic record')
  assert.equal(rejectedRecord.mutations, 2)
  assert.ok(Array.isArray(rejectedRecord.sandboxWarnings))
  assert.equal(rejectedRecord.sandboxWarnings.length, 16)
  assert.deepEqual(rejectedRecord.sandboxWarnings[0], {
    kind: 'console',
    level: 'warn',
    scriptId: '__dsh_official_mvu__',
    message: 'MVU outError: JSONPatch path /stat_data/time rejected by schema'
  })
  assert.equal('hugeExtra' in rejectedRecord.sandboxWarnings[0], false)
  assert.equal(rejectedRecord.sandboxWarnings[1].message.length, 500)
  assert.equal(rejectedRecord.sandboxWarnings.some(item => item.kind === 'dispatch'), false)
})

test('helper-script-runtime attaches sandbox console/toastr warnings without eventId to active mvu-work pending diagnostics', async () => {
  const client = loadClientExports()
  const listeners = new Map()
  const posted = []
  let frameContentWindow
  const fakeWindow = {
    crypto: { randomUUID: () => 'tok-1' },
    setTimeout,
    clearTimeout,
    navigator: { userAgent: 'Chrome/158.0' },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    }
  }
  const fakeDocument = {
    body: { appendChild() {} },
    documentElement: { appendChild() {} },
    createElement(tag) {
      if (tag === 'iframe') {
        frameContentWindow = {
          postMessage(msg) { posted.push(msg) }
        }
        return {
          hidden: false,
          style: {},
          contentWindow: frameContentWindow,
          addEventListener() {},
          removeEventListener() {},
          remove() {}
        }
      }
      return {
        hidden: true,
        style: {},
        isConnected: true,
        appendChild() {},
        remove() {}
      }
    },
    querySelectorAll() { return [] }
  }

  const fallbackDiagnostics = []
  const runtime = client.createTavernHelperScriptRuntime({
    window: fakeWindow,
    document: fakeDocument,
    mvuWorkEventDeferQuietMs: 10,
    mvuWorkEventDeferMaxMs: 50,
    rpc: async (method, args) => {
      if (method === 'recordMvuRuntimeDiagnostic' && args?.diagnostic?.kind === 'console') fallbackDiagnostics.push(args)
      return { ok: true }
    }
  })

  try {
    runtime.sync('session-1', {
      chatId: 'chat-1',
      tavernHelper: { chatId: 'chat-1', lifecycleRevision: 1, stateRevision: 1, messages: [] },
      tavernMvuRuntime: { owner: 'official', assetUrl: '/api/dsh-tavern/official-mvu/bundle.js' },
      tavernHelperScripts: []
    })

    const onMessage = Array.from(listeners.get('message'))[0]
    // Activate document and mark subscriptions ready.
    onMessage({
      source: frameContentWindow,
      data: { type: 'dsh-tavern-helper-document', token: 'tok-1', documentToken: 'doc-1' }
    })
    onMessage({
      source: frameContentWindow,
      data: {
        type: 'dsh-tavern-helper-subscriptions',
        token: 'doc-1',
        ready: true,
        names: ['MESSAGE_RECEIVED'],
        scripts: [{ id: '__dsh_official_mvu__', ready: true, failed: false }]
      }
    })

    const diagnostics = []
    const emitPromise = runtime.emit('MESSAGE_RECEIVED', [0], undefined, diagnostics, 'mvu-work:evt-1')

    // Warning with explicit eventId
    onMessage({
      source: frameContentWindow,
      data: {
        type: 'dsh-tavern-helper-diagnostic',
        token: 'doc-1',
        eventId: 'mvu-work:evt-1',
        scriptId: '__dsh_official_mvu__',
        level: 'warn',
        message: 'sync warning during mvu-work'
      }
    })
    // Warning without eventId (e.g. deferred toastr.warning during active mvu-work)
    onMessage({
      source: frameContentWindow,
      data: {
        type: 'dsh-tavern-helper-diagnostic',
        token: 'doc-1',
        eventId: '',
        scriptId: '__dsh_official_mvu__',
        level: 'warn',
        message: 'deferred toastr warning during mvu-work'
      }
    })
    onMessage({
      source: frameContentWindow,
      data: {
        type: 'dsh-tavern-helper-event-complete',
        token: 'doc-1',
        eventId: 'mvu-work:evt-1',
        args: [0]
      }
    })

    await emitPromise

    const messages = diagnostics.filter(item => item.kind === 'console').map(item => item.message)
    assert.deepEqual(messages, [
      'sync warning during mvu-work',
      'deferred toastr warning during mvu-work'
    ])
    assert.equal(fallbackDiagnostics.length, 0)
  } finally {
    runtime.dispose()
  }
})
