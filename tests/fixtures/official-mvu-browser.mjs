import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createTavernScriptHostAdapter } from '../../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { createTavernScriptDispatch } from '../../tavern-plugin/lib/domain/tavern-script-dispatch.js'
import { projectTavernHelperContext } from '../../tavern-plugin/lib/domain/tavern-helper-context.js'

const plugin = new URL('../../tavern-plugin/lib/', import.meta.url)
const assetType = key => ({
  css: 'text/css', woff2: 'font/woff2', ttf: 'font/ttf',
})[key.split('.').at(-1)] || 'application/javascript'

// A desktop page with the shipped Helper client and official MVU asset. Only
// the test's own RPC is exposed; requests for third-party assets stay offline.
export async function withOfficialMvuBrowser({ chat, card, worldbook }, run) {
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    const assetPaths = new Map([
      ['/mvu.js', 'vendor/magvarupdate/host-build/artifact/bundle.js'],
      ['/api/dsh-tavern/client-assets/tavern.css', 'client-assets/tavern.css'],
      ...['vue/vue.runtime.global.prod.js', 'vue-router/vue-router.global.prod.js', 'jquery-ui/jquery-ui.min.js',
        'jquery/jquery.min.js', 'lodash/lodash.min.js', 'zod/index.mjs', 'yaml/index.mjs',
        'marked/marked.umd.js', 'fontawesome/css/all.min.css', 'fontawesome/webfonts/fa-solid-900.woff2',
        'fontawesome/webfonts/fa-solid-900.ttf'].map(path => ['/api/dsh-tavern/vendor/runtime-assets/' + path, 'vendor/runtime-assets/' + path]),
    ])
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'http://mvu.fixture') return route.abort()
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<main>Official MVU fixture</main>' })
      if (url.pathname === '/version') return route.fulfill({ json: { pkgVersion: '1.12.14' } })
      const asset = assetPaths.get(url.pathname)
      if (!asset) return route.abort()
      return route.fulfill({ contentType: assetType(asset), body: await readFile(new URL(asset, plugin)) })
    })
    const gate = createTavernScriptDispatch()
    let settling = false
    const adapter = createTavernScriptHostAdapter({
      resolveChat: async () => chat,
      writeChat: async saved => {
        assert.equal(settling, false, 'settlement must not write the authority directly')
        Object.assign(chat, structuredClone(saved))
      },
      readCard: async () => card, worldBooks: { bound: async () => null }, scriptDispatch: gate,
    })
    const view = { chatId: chat.id, card, tavernHelper: projectTavernHelperContext(chat),
      tavernHelperWorldbook: worldbook, tavernRuntimePolicy: { trustedCardMode: true },
      tavernMvuRuntime: { owner: 'official', assetUrl: '/mvu.js' }, tavernHelperScripts: [],
    }
    const errors = []
    await page.exposeFunction('hostRpc', async (method, args) => {
      if (method === 'poll') {
        const result = await gate.claimWithContext(chat.sessionId, 'browser', true, '', { workContextVersion: 1, full: true })
        if (result.event) {
          assert.equal(gate.start(chat.sessionId, result.event.id, result.leaseToken, 'browser').started, true)
          result.event.leaseToken = result.leaseToken
        }
        return result
      }
      if (method === 'complete') return gate.complete(chat.sessionId, args.id, args.args, 'browser', args.leaseToken, args.error, args.diagnostics)
      if (method === 'updateTavernHelperMessages') return adapter.updateMessages(chat.sessionId, args.messages, 0, args.eventId)
      if (method === 'updateTavernHelperVariables') return args.option?.type === 'global' ? { updated: true }
        : adapter.updateVariables(chat.sessionId, args.option, args.variables, 0, args.eventId)
      if (method === 'getTavernHelperWorldbook') return { worldbook }
      if (method === 'getTavernHelperContext') return { context: await adapter.context(chat.sessionId) }
      if (method === 'saveTavernExtensionSettings') return { updated: true, extensionSettings: args.settings }
      if (method === 'loadTavernWorldInfo') return { worldInfo: { entries: Object.fromEntries(
        (worldbook?.entries || []).map(entry => [entry.uid, { ...entry, comment: entry.name }])) } }
      if (method === 'runtimeError') errors.push(args)
      return {}
    })
    await page.goto('http://mvu.fixture/')
    await page.evaluate(source => {
      window.__dshTavernHeadless = true
      window.__ModuleLoader__ = { load(definition) { window.client = definition.factory(() => ({})) } }
      window.eval(source)
    }, await readFile(new URL('client.js', plugin), 'utf8'))
    await page.evaluate(({ id, view }) => {
      const runtime = client.createTavernHelperScriptRuntime({
        rpc: hostRpc, onMutation() {}, resolveError() {},
        reportError(source, error) { void hostRpc('runtimeError', String(source) + ': ' + error.message) },
        async onReady() {
          await runtime.emit('CHAT_CHANGED', [view.chatId], view.tavernHelper)
          window.fixtureReady = true
        },
      })
      runtime.sync(id, view)
      async function poll() {
        try {
          const { event } = await hostRpc('poll')
          if (event) {
            const diagnostics = []
            let error = '', args = []
            try { args = await runtime.emit(event.name, event.args, event.context, diagnostics, event.id) }
            catch (cause) { error = cause.message }
            await hostRpc('complete', { id: event.id, leaseToken: event.leaseToken, args, error, diagnostics })
          }
        } finally { setTimeout(poll, 25) }
      }
      void poll()
    }, { id: chat.sessionId, view })
    await page.waitForFunction(() => window.fixtureReady === true, null, { timeout: 10000 })
    settling = true
    gate.touch(chat.sessionId, 'browser', true)
    const result = await run(adapter)
    assert.deepEqual(errors, [])
    return result
  } finally { await browser.close() }
}
