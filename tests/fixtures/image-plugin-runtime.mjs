import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { syntheticFixture } from '../helpers/synthetic-link-fixture.mjs'
import { pathToFileURL } from 'node:url'
import { Readable, Writable } from 'node:stream'

export const IMAGE_PLUGIN_SOURCE = new URL('../../tavern-plugin/packages/dsh-tavern-image-bundled/', import.meta.url)
export const IMAGE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==', 'base64')
export const imageJson = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } })

/** Real plugin routes and on-disk state, only the external services are mocked. */
export async function imagePluginFixture(t, { config = {}, definitions, files = {}, llm, tavern, tools, credentials, webOrigin = 'http://127.0.0.1:31867' } = {}) {
  const savedFetch = globalThis.fetch
  const runtimes = []
  const logs = []
  // Registered before the fixture so the runtimes close before its audited cleanup.
  t.after(async () => {
    await Promise.all(runtimes.map(runtime => runtime.close()))
    globalThis.fetch = savedFetch
  })
  // The plugin publishes with hard links: one registered synthetic fixture (tests/helpers/synthetic-link-fixture.mjs).
  const root = syntheticFixture(t, 'tavern-image-feature-')
  // The card studio keeps its gallery two levels above the plugin (data/image-cache), so mirror the installed layout.
  const pluginRoot = join(root, 'data', 'plugins', 'dsh-tavern-image')
  await mkdir(join(root, 'data', 'plugins'), { recursive: true })
  await cp(IMAGE_PLUGIN_SOURCE, pluginRoot, { recursive: true })
  if (definitions) await writeFile(join(pluginRoot, 'definitions.json'), JSON.stringify(definitions))
  for (const [name, value] of Object.entries(files)) await writeFile(join(pluginRoot, name), JSON.stringify(value))
  const defaults = {
    imageEnabled: true,
    imageBackend: 'atlascloud', activeImageChannel: 'atlas', plannerProvider: 'mock', plannerModel: 'planner',
    characterAutoUpdate: false,
    imageChannels: [{ id: 'atlas', provider: 'atlascloud', name: 'atlas cloud', baseUrl: 'https://atlas.example.test/api/v1', model: 'test-edit', apiKey: 'TEST_SECRET', options: { sizeMode: 'none', pollIntervalMs: 1 } }],
    ...config,
  }
  async function start(overrides = {}) {
    const routes = new Map(), disposers = []
    const ctx = {
      llm, tavern, tools, credentials,
      attachments: { saveImage: async () => ({ attachmentId: 'test-attachment' }) },
      logger: Object.fromEntries(['info', 'warn', 'error'].map(key => [key, (...args) => logs.push(args.join(' '))])),
      webServer: { getOrigin: () => typeof webOrigin === 'function' ? webOrigin() : webOrigin, register({ path, handler }) { routes.set(path, handler); return () => routes.delete(path) } },
      inject(names, setup) { if (names.every(name => this[name])) setup(this) },
      effect(setup) { const dispose = setup(); if (typeof dispose === 'function') disposers.push(dispose); return dispose },
      on(event, callback) { if (event === 'dispose') disposers.push(callback) },
    }
    const { apply } = await import(pathToFileURL(join(pluginRoot, 'lib/index.js')).href + '?instance=' + runtimes.length)
    apply(ctx, { ...defaults, ...overrides })
    const runtime = {
      routes,
      // Async disposers (the plugin's pending job writes) settle before the fixture removes its directory.
      close() { return Promise.all(disposers.splice(0).reverse().map(dispose => dispose())) },
      async request(route, body, method = body === undefined ? 'GET' : 'POST', headers = {}) {
        if (route === 'definitions' && body?.definitions && !Object.hasOwn(body.definitions, 'revision')) {
          const state = await this.request('state')
          body = { ...body, definitions: { ...body.definitions, revision: state.body.definitions.revision } }
        }
        const url = route.startsWith('/') ? route : '/plugins/dsh-tavern-image/' + route
        if (url.startsWith('/dsh-tavern-gen/')) { for (let i = 0; i < 100 && !routes.has('/dsh-tavern-gen/api'); i++) await new Promise(resolve => setTimeout(resolve, 5)) }
        const handler = routes.get(url.split('?')[0]) || [...routes].find(([path]) => url.startsWith(path + '/'))?.[1]
        if (!handler) throw new Error('unregistered route ' + route)
        return new Promise((done, reject) => {
          const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
          Object.assign(request, { method, url, headers: { host: 'localhost', 'content-type': 'application/json', ...headers } })
          const chunks = []
          const response = new Writable({
            write(chunk, _encoding, callback) { chunks.push(chunk); callback() },
          })
          response.headersSent = false
          response.writeHead = (status, headers) => {
            response.status = status
            response.headers = headers
            response.headersSent = true
          }
          response.once('error', reject)
          response.once('finish', () => {
            const bytes = Buffer.concat(chunks)
            const { status, headers } = response
            try { done({ status, headers, bytes, body: /json/.test(headers?.['content-type'] || '') ? JSON.parse(bytes.toString()) : null }) }
            catch (error) { reject(error) }
          })
          Promise.resolve(handler(request, response)).catch(reject)
        })
      },
      async terminal(id) {
        // Poll by time, not a count of 5 ms turns: a loaded gate ran out of turns before the job finished.
        for (const end = Date.now() + 30000; Date.now() < end;) {
          const result = await this.request('jobs?id=' + id)
          if (['done', 'failed', 'uncertain', 'cancelled'].includes(result.body?.job?.state)) return result.body.job
          await new Promise(resolve => setTimeout(resolve, 5))
        }
        throw new Error('job did not reach terminal state')
      },
    }
    runtimes.push(runtime)
    return runtime
  }
  return { start, root, pluginRoot, logs, read: async name => JSON.parse(await readFile(join(pluginRoot, name), 'utf8')) }
}
