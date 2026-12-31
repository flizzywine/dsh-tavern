import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'

import {
  applyTavernSettingsPatch,
  presentTavernSettings,
  resolveModelProviderRouting,
} from '../tavern-plugin/lib/domain/tavern-settings.js'
import {
  applyNanoGptHeaderFallback,
  applyProviderRoutingToPayload,
  isNanoGptBaseUrl,
  parseNanoGptProvidersResponse,
} from '../tavern-plugin/lib/domain/provider-routing.js'
import {
  PI_AI_REQUEST_PAYLOAD_ACTIVE_SYMBOL,
  PI_AI_REQUEST_PAYLOAD_MARKER,
  patchPiAiRequestPayloadSource,
} from '../tavern-plugin/lib/domain/pi-ai-request-payload.js'
import { registerProviderRoutingHooks } from '../tavern-plugin/lib/hooks/provider-routing.js'
import { createSettingsHandlers } from '../tavern-plugin/lib/rpc/settings.js'
import { patchPiAiRequestPayload } from '../bin/pi-ai-nonstream-patch.mjs'
import {
  buildProtocolBody,
  createProtocolTransport,
} from '../tavern-plugin/packages/dsh-tavern-STcontext/lib/protocol-transport.mjs'

function createMockWaterfallCtx() {
  const listeners = new Map()
  return {
    on(name, cb) {
      const list = listeners.get(name) || []
      list.push(cb)
      listeners.set(name, list)
      return () => {
        const current = listeners.get(name) || []
        const idx = current.indexOf(cb)
        if (idx >= 0) current.splice(idx, 1)
      }
    },
    waterfall(name, ...args) {
      const inner = args.pop()
      const chain = [...(listeners.get(name) || [])]
      const dispatch = () => {
        const cb = chain.shift()
        if (!cb) return inner()
        return cb(...args, () => dispatch())
      }
      return dispatch()
    },
  }
}

test('modelProviderRouting 设置读写、规范化、向后兼容与清理', () => {
  assert.equal(resolveModelProviderRouting({}, 'nanogpt', 'google/gemma-4-31b-it'), null)
  assert.deepEqual(presentTavernSettings({}).modelProviderRouting, {})

  let doc = applyTavernSettingsPatch({}, {
    modelProviderRouting: {
      provider: 'nanogpt',
      model: 'google/gemma-4-31b-it',
      only: [' creekside ', '', 'inferact', 'creekside'],
    },
  })
  assert.deepEqual(resolveModelProviderRouting(doc, 'nanogpt', 'google/gemma-4-31b-it'), {
    only: ['creekside', 'inferact'],
    allowFallbacks: false,
  })
  assert.deepEqual(presentTavernSettings(doc).modelProviderRouting, {
    nanogpt: {
      'google/gemma-4-31b-it': { only: ['creekside', 'inferact'], allowFallbacks: false },
    },
  })

  doc = applyTavernSettingsPatch(doc, {
    modelProviderRouting: {
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      only: ['anthropic'],
      allowFallbacks: true,
    },
  })
  assert.deepEqual(resolveModelProviderRouting(doc, 'openrouter', 'anthropic/claude-sonnet-4'), {
    only: ['anthropic'],
    allowFallbacks: true,
  })

  // Clearing one entry removes empty provider and empty root key
  doc = applyTavernSettingsPatch(doc, {
    modelProviderRouting: {
      provider: 'nanogpt',
      model: 'google/gemma-4-31b-it',
      only: [],
    },
  })
  assert.equal(resolveModelProviderRouting(doc, 'nanogpt', 'google/gemma-4-31b-it'), null)
  assert.equal(Object.hasOwn(doc.modelProviderRouting, 'nanogpt'), false)

  doc = applyTavernSettingsPatch(doc, {
    modelProviderRouting: {
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      routing: null,
    },
  })
  assert.equal(Object.hasOwn(doc, 'modelProviderRouting'), false)

  // Reject invalid inputs
  assert.throws(() => applyTavernSettingsPatch({}, {
    modelProviderRouting: { provider: '__proto__', model: 'm', only: ['a'] },
  }), /无效的模型服务/)
  assert.throws(() => applyTavernSettingsPatch({}, {
    modelProviderRouting: { provider: 'nanogpt', model: '', only: ['a'] },
  }), /无效的模型标识/)
  assert.throws(() => applyTavernSettingsPatch({}, {
    modelProviderRouting: { provider: 'nanogpt', model: 'm', only: 'creekside' },
  }), /必须是数组/)
  assert.throws(() => applyTavernSettingsPatch({}, {
    modelProviderRouting: { provider: 'nanogpt', model: 'm', only: ['creekside'], allowFallbacks: 'yes' },
  }), /必须是布尔值/)
})

test('request-payload 钩子注入与不覆盖显式字段', () => {
  const ctx = createMockWaterfallCtx()
  const routes = {
    'nanogpt::google/gemma-4-31b-it': { only: ['creekside'], allowFallbacks: false },
    'openrouter::openai/gpt-4.1': { only: ['openai', 'azure'], allowFallbacks: true },
  }
  registerProviderRoutingHooks(ctx, {
    getRouting: (provider, model) => routes[`${provider}::${model}`] || null,
    isPayloadPatchActive: () => true,
  })

  const nanoOut = ctx.waterfall(
    'llm-pi-ai/request-payload',
    { provider: 'nanogpt', model: 'google/gemma-4-31b-it', baseURL: 'https://nano-gpt.com/api/v1' },
    { model: 'google/gemma-4-31b-it', messages: [] },
    () => ({ model: 'google/gemma-4-31b-it', messages: [] }),
  )
  assert.deepEqual(nanoOut.provider, { only: ['creekside'], allow_fallbacks: false })

  const orOut = ctx.waterfall(
    'llm-pi-ai/request-payload',
    { provider: 'openrouter', model: 'openai/gpt-4.1', baseURL: 'https://openrouter.ai/api/v1' },
    { model: 'openai/gpt-4.1', messages: [], provider: { sort: 'price' } },
    () => ({ model: 'openai/gpt-4.1', messages: [], provider: { sort: 'price' } }),
  )
  assert.deepEqual(orOut.provider, { sort: 'price', only: ['openai', 'azure'], allow_fallbacks: true })

  // Explicit fields on params.provider are preserved
  const preserved = applyProviderRoutingToPayload(
    { model: 'm', provider: { only: ['explicit'], sort: 'throughput' } },
    { only: ['creekside'], allowFallbacks: false },
  )
  assert.deepEqual(preserved.provider, { only: ['explicit'], sort: 'throughput', allow_fallbacks: false })

  // Unconfigured model passes through untouched
  const untouched = ctx.waterfall(
    'llm-pi-ai/request-payload',
    { provider: 'nanogpt', model: 'other-model', baseURL: 'https://nano-gpt.com/api/v1' },
    { model: 'other-model', messages: [] },
    () => ({ model: 'other-model', messages: [] }),
  )
  assert.equal(Object.hasOwn(untouched, 'provider'), false)
})

test('OpenUncensored uses routing instead of provider and model pins replace service defaults', () => {
  const ctx = createMockWaterfallCtx()
  registerProviderRoutingHooks(ctx, {
    getRouting: (_provider, model) => model === 'pinned' ? { only: ['nanogpt'], allowFallbacks: false } : null,
  })
  const defaults = { routing: { only: ['openuncensored'], allow_fallbacks: true, strategy: 'speed' } }
  const dispatch = (model, baseURL = 'https://api.openuncensored.com/v1') => ctx.waterfall(
    'llm-pi-ai/request-payload', { provider: 'custom', model, baseURL }, defaults, () => defaults,
  )
  assert.deepEqual(dispatch('pinned'), { routing: { only: ['nanogpt'], allow_fallbacks: false, strategy: 'speed' } })
  assert.equal(dispatch('other'), defaults)
  assert.deepEqual(dispatch('pinned', 'https://api.openuncensored.com.example.org/v1').provider,
    { only: ['nanogpt'], allow_fallbacks: false })
})

test('补丁未生效时 NanoGPT 单选上游自动降级注入 X-Provider 请求头', () => {
  assert.equal(isNanoGptBaseUrl('https://nano-gpt.com/api/v1'), true)
  assert.equal(isNanoGptBaseUrl('https://api.nano-gpt.com/v1'), true)
  assert.equal(isNanoGptBaseUrl('https://openrouter.ai/api/v1'), false)

  let patchActive = false
  const ctx = createMockWaterfallCtx()
  const routes = {
    'nanogpt::single': { only: ['creekside'], allowFallbacks: false },
    'nanogpt::multi': { only: ['creekside', 'inferact'], allowFallbacks: false },
    'openrouter::single': { only: ['deepinfra'], allowFallbacks: false },
  }
  registerProviderRoutingHooks(ctx, {
    getRouting: (provider, model) => routes[`${provider}::${model}`] || null,
    isPayloadPatchActive: () => patchActive,
  })

  // Inactive patch + NanoGPT + 1 upstream -> X-Provider injected
  const h1 = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', { provider: 'nanogpt', model: 'single', baseURL: 'https://nano-gpt.com/api/v1' }, h1, () => h1)
  assert.equal(h1.get('x-provider'), 'creekside')

  // Existing X-Provider is not overwritten
  const hExisting = new Headers({ 'X-Provider': 'manual' })
  assert.equal(applyNanoGptHeaderFallback(hExisting, { only: ['creekside'], allowFallbacks: false }, 'https://nano-gpt.com/api/v1'), false)
  assert.equal(hExisting.get('x-provider'), 'manual')

  // Inactive patch + NanoGPT + 2 upstreams -> no X-Provider
  const h2 = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', { provider: 'nanogpt', model: 'multi', baseURL: 'https://nano-gpt.com/api/v1' }, h2, () => h2)
  assert.equal(h2.get('x-provider'), null)

  // Inactive patch + OpenRouter + 1 upstream -> no X-Provider
  const h3 = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', { provider: 'openrouter', model: 'single', baseURL: 'https://openrouter.ai/api/v1' }, h3, () => h3)
  assert.equal(h3.get('x-provider'), null)

  // Active patch -> no X-Provider fallback needed
  patchActive = true
  const h4 = new Headers()
  ctx.waterfall('llm-pi-ai/request-headers', { provider: 'nanogpt', model: 'single', baseURL: 'https://nano-gpt.com/api/v1' }, h4, () => h4)
  assert.equal(h4.get('x-provider'), null)
})

test('STcontext 旁路同步透传模型级 provider: { only, allow_fallbacks }', async () => {
  const bodyWithRouting = buildProtocolBody(
    { api: 'openai-completions', compat: {}, providerRouting: { only: ['creekside'], allowFallbacks: false } },
    { messages: [{ role: 'user', content: 'hi' }] },
    { model: 'google/gemma-4-31b-it', maxTokens: 128 },
  )
  assert.deepEqual(bodyWithRouting.provider, { only: ['creekside'], allow_fallbacks: false })

  const bodyWithoutRouting = buildProtocolBody(
    { api: 'openai-completions', compat: {} },
    { messages: [{ role: 'user', content: 'hi' }] },
    { model: 'google/gemma-4-31b-it', maxTokens: 128 },
  )
  assert.equal(Object.hasOwn(bodyWithoutRouting, 'provider'), false)

  // End-to-end capture + serialize + stream via ctx.waterfall
  const waterfallCtx = createMockWaterfallCtx()
  registerProviderRoutingHooks(waterfallCtx, {
    getRouting: (provider, model) => (
      provider === 'nanogpt' && model === 'google/gemma-4-31b-it'
        ? { only: ['creekside', 'inferact'], allowFallbacks: true }
        : null
    ),
    isPayloadPatchActive: () => true,
  })
  const sent = []
  const fakeCtx = {
    waterfall: waterfallCtx.waterfall.bind(waterfallCtx),
    llm: {
      listConfigurableProviders: () => [{
        provider: 'nanogpt',
        settingsNs: 'llm-pi-ai',
        settingsPath: ['providers', 'nanogpt'],
      }],
    },
    get(name) {
      if (name === 'settings') {
        return {
          describe: () => [{
            ns: 'llm-pi-ai',
            revision: 1,
            value: {
              providers: {
                nanogpt: {
                  api: 'openai-completions',
                  baseURL: 'https://nano-gpt.com/api/v1',
                  apiKeyEnv: 'NANOGPT_API_KEY',
                },
              },
            },
          }],
        }
      }
      if (name === 'credentials') {
        return { resolve: async () => ({ value: 'sk-test-key' }) }
      }
      return undefined
    },
  }
  const transport = createProtocolTransport(fakeCtx, {
    fetchImpl: async (url, init) => {
      sent.push({ url, body: JSON.parse(init.body) })
      return new Response(JSON.stringify({
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'ok' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  const captured = transport.capture({ provider: 'nanogpt', model: 'google/gemma-4-31b-it' })
  const serialized = JSON.parse(captured.serialize(
    { messages: [{ role: 'user', content: 'hello' }] },
    { model: 'google/gemma-4-31b-it', maxTokens: 64 },
  ))
  assert.deepEqual(serialized.provider, { only: ['creekside', 'inferact'], allow_fallbacks: true })

  const chunks = []
  for await (const chunk of captured.stream(
    { messages: [{ role: 'user', content: 'hello' }] },
    { model: 'google/gemma-4-31b-it', maxTokens: 64 },
  )) {
    chunks.push(chunk)
  }
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].body.provider, { only: ['creekside', 'inferact'], allow_fallbacks: true })
})

test('NanoGPT 上游提供商代理接口 URL 编码、解析排序与错误处理', async () => {
  const seenUrls = []
  const samplePayload = {
    canonicalId: 'google/gemma-4-31b-it',
    displayName: 'Gemma 4 31B',
    supportsProviderSelection: true,
    providers: [
      {
        provider: 'offline-one',
        displayName: 'Offline One',
        available: false,
        supportsPromptCaching: true,
        pricing: { inputPer1kTokens: 0.0001, outputPer1kTokens: 0.0002, cacheReadInputPer1kTokens: 0.00001 },
        quantization: 'unknown',
        uptime: { uptimePct: 50 },
      },
      {
        provider: 'nocache',
        displayName: 'No Cache',
        available: true,
        supportsPromptCaching: false,
        pricing: { inputPer1kTokens: 0.0001, outputPer1kTokens: 0.0002 },
        quantization: 'fp8',
        uptime: { uptimePct: 100 },
        tps: 200,
        ttftMs: 400,
      },
      {
        provider: 'creekside',
        displayName: 'Creekside Compute',
        available: true,
        supportsPromptCaching: true,
        pricing: { inputPer1kTokens: 0.000095, outputPer1kTokens: 0.00028, cacheReadInputPer1kTokens: 0.0000112 },
        quantization: 'nvfp4',
        uptime: { uptimePct: 99.97 },
        tps: 140.3,
        ttftMs: 851,
        cacheReadRate: 0.5217,
      },
      {
        provider: 'inferact',
        displayName: 'Inferact',
        available: true,
        supportsPromptCaching: true,
        pricing: { inputPer1kTokens: 0.0001266, outputPer1kTokens: 0.0003587, cacheReadInputPer1kTokens: 0.00001266 },
        quantization: 'nvfp4',
        uptime: { uptimePct: 100 },
      },
    ],
  }

  const parsed = parseNanoGptProvidersResponse(samplePayload)
  assert.equal(parsed.canonicalId, 'google/gemma-4-31b-it')
  assert.deepEqual(parsed.providers.map(p => p.provider), ['creekside', 'inferact', 'nocache', 'offline-one'])
  assert.equal(parsed.providers[0].cacheReadRate, 0.5217)
  assert.equal(parsed.providers[0].uptimePct, 99.97)
  assert.equal(parsed.providers[0].tps, 140.3)
  assert.equal(parsed.providers[0].ttftMs, 851)
  assert.equal(parsed.providers[3].quantization, null)

  const handlers = createSettingsHandlers({
    fetchImpl: async url => {
      seenUrls.push(url)
      if (url.includes('missing')) return new Response('{}', { status: 404 })
      if (url.includes('boom')) return new Response('{}', { status: 502 })
      return new Response(JSON.stringify(samplePayload), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })

  const ok = await handlers.listNanoGptModelProviders({ modelId: 'google/gemma-4-31b-it' })
  assert.equal(seenUrls[0], 'https://nano-gpt.com/api/models/google%2Fgemma-4-31b-it/providers')
  assert.equal(ok.providers[0].provider, 'creekside')

  await assert.rejects(() => handlers.listNanoGptModelProviders({ modelId: '' }), /模型标识无效/)
  await assert.rejects(() => handlers.listNanoGptModelProviders({ modelId: 'missing/model' }), /未找到模型/)
  await assert.rejects(() => handlers.listNanoGptModelProviders({ modelId: 'boom/model' }), /HTTP 502/)
})

test('pi-ai request-payload 运行时补丁幂等、可检测状态且漂移时不修改文件', async t => {
  const adapterFixture = `const iterator = toStreamChunks(snapshot.models.streamSimple(model, context, {
\t\t\t\t\t...profileOptions(profile, reasoning, apiKey),
\t\t\t\t\tsignal: watchdog.signal,
\t\t\t\t\theaders: requestHeaders(profile.headers, options, model.baseUrl, this.config.prepareHeaders)
\t\t\t\t}), model.contextWindow, options.signal, model.id, digest)[Symbol.asyncIterator]();
const adapter = new PiAiAdapter({
\t\tprofiles,
\t\tresolveApiKey,
\t\tauth,
\t\tprepareHeaders: (request, headers) => ctx.waterfall("llm-pi-ai/request-headers", request, headers, () => headers),
\t\tresolveAttachments: () => ctx.get("attachments"),
});`

  const first = patchPiAiRequestPayloadSource(adapterFixture)
  assert.equal(first.status, 'applied')
  assert.ok(first.text.includes(PI_AI_REQUEST_PAYLOAD_MARKER))
  assert.ok(first.text.includes('llm-pi-ai/request-payload'))
  assert.ok(first.text.includes('onPayload'))

  const second = patchPiAiRequestPayloadSource(first.text)
  assert.equal(second.status, 'patched')
  assert.equal(second.text, first.text)

  const drifted = patchPiAiRequestPayloadSource(adapterFixture.replace('request-headers', 'changed-hook'))
  assert.equal(drifted.status, 'unmatched')

  // File-level patch idempotency & drift guard
  const root = await mkdtemp(path.join(tmpdir(), 'pi-ai-request-payload-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const adapterDirectory = path.join(root, 'dsh-llm-pi-ai')
  await mkdir(path.join(adapterDirectory, 'lib'), { recursive: true })
  await writeFile(path.join(adapterDirectory, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-llm-pi-ai' }))
  const adapterFile = path.join(adapterDirectory, 'lib', 'index.js')
  await writeFile(adapterFile, adapterFixture)

  assert.equal(patchPiAiRequestPayload({ adapterDirectory }), true)
  assert.equal(patchPiAiRequestPayload({ adapterDirectory }), false)
  const patchedText = await readFile(adapterFile, 'utf8')
  assert.ok(patchedText.includes('dsh-tavern.pi-ai-request-payload-patch'))
  assert.equal(typeof PI_AI_REQUEST_PAYLOAD_ACTIVE_SYMBOL, 'symbol')

  const badFixture = adapterFixture.replace('this.config.prepareHeaders', 'this.config.other')
  await writeFile(adapterFile, badFixture)
  assert.equal(patchPiAiRequestPayload({ adapterDirectory }), null)
  assert.equal(await readFile(adapterFile, 'utf8'), badFixture)
})

test('settings.models.provider-card keyed 槽位仅登记单一组合组件，避免同 key 冲突', async () => {
  const clientMain = await readFile(new URL('../tavern-plugin/src/client/main.js', import.meta.url), 'utf8')
  const registrations = clientMain.match(/slots\.register\s*\(\s*\{[^}]*name:\s*["']settings\.models\.provider-card["']/g) || []
  assert.equal(registrations.length, 1, 'keyed 槽位 settings.models.provider-card 每个 settingsNs 只能登记一次')
  assert.match(clientMain, /ProviderCardExtras/)
  assert.match(clientMain, /React\.createElement\(ProviderParallelism,\s*props\)/)
  assert.match(clientMain, /React\.createElement\(ProviderRouting,\s*props\)/)
  assert.match(clientMain, /listConfigurableProviders\(\)\.then\([\s\S]*?\.catch\(\(\)\s*=>\s*\{\}\)/)
  assert.match(clientMain, /scope\.effect\(\(\)\s*=>\s*scope\.remote\.\$on\("llm\/adapters-updated",\s*sync\)/)
})

test('ProviderParallelism 与 ProviderRouting 同时兼容 0.2.2 <details> 与 0.3.0 FoldSection 挂载', async t => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/provider-routing.js', import.meta.url), 'utf8')
  const dom = new JSDOM('<!doctype html><ul></ul>')
  t.after(() => dom.window.close())
  const { document } = dom.window

  const sandbox = {
    document,
    URL,
    console,
    globalThis: {},
  }
  const factory = vm.runInNewContext(`${source}\n;createProviderRoutingFeature;`, sandbox)
  const { findProviderEditorFoldAnchor, mountProviderEditorExtension } = factory({
    React: { createElement: () => null },
    ReactDOM: { createPortal: () => null },
    rpc: async () => ({}),
    HelpTip: () => null,
  })

  // 1) DSH 0.2.2: <details> as direct child of editor
  const row022 = document.createElement('li')
  row022.innerHTML = '<div class="editor"><div class="field"></div><details><summary>自定义设置</summary></details></div>'
  const anchor022 = findProviderEditorFoldAnchor(row022)
  assert.equal(anchor022?.before.tagName, 'DETAILS')

  const p022 = mountProviderEditorExtension(row022, 'dsh-tavern-provider-parallelism')
  const r022 = mountProviderEditorExtension(row022, 'dsh-tavern-provider-routing')
  assert.ok(p022?.node && r022?.node)
  assert.equal(mountProviderEditorExtension(row022, 'dsh-tavern-provider-routing')?.node, r022.node)
  assert.deepEqual(
    [...anchor022.editor.children].map(el => el.className || el.tagName.toLowerCase()),
    ['field', 'dsh-tavern-provider-parallelism', 'dsh-tavern-provider-routing', 'details'],
  )

  // 2) DSH 0.3.0-rc.1: FoldSection (<section class="..._fold">) instead of <details>
  const row030 = document.createElement('li')
  row030.innerHTML = [
    '<div class="jrmgQW_editor">',
    '  <div class="jrmgQW_field"></div>',
    '  <section class="jrmgQW_fold" aria-label="模型"></section>',
    '  <section class="jrmgQW_fold" aria-label="高级设置"></section>',
    '</div>',
  ].join('')
  const anchor030 = findProviderEditorFoldAnchor(row030)
  assert.equal(anchor030?.before.getAttribute('aria-label'), '高级设置')

  const p030 = mountProviderEditorExtension(row030, 'dsh-tavern-provider-parallelism')
  const r030 = mountProviderEditorExtension(row030, 'dsh-tavern-provider-routing')
  assert.ok(p030?.node && r030?.node)
  assert.equal(mountProviderEditorExtension(row030, 'dsh-tavern-provider-parallelism')?.node, p030.node)
  assert.deepEqual(
    [...anchor030.editor.children].map(el => el.getAttribute('aria-label') || el.className),
    ['jrmgQW_field', '模型', 'dsh-tavern-provider-parallelism', 'dsh-tavern-provider-routing', '高级设置'],
  )

  // 3) Credential-only / unknown editor without details or FoldSection does not mount
  const rowUnknown = document.createElement('li')
  rowUnknown.innerHTML = '<div class="jrmgQW_addBlock"><p class="jrmgQW_advancedHint"></p></div>'
  assert.equal(findProviderEditorFoldAnchor(rowUnknown), null)
  assert.equal(mountProviderEditorExtension(rowUnknown, 'dsh-tavern-provider-parallelism'), null)
  assert.equal(mountProviderEditorExtension(rowUnknown, 'dsh-tavern-provider-routing'), null)
  assert.equal(rowUnknown.querySelector('.dsh-tavern-provider-parallelism, .dsh-tavern-provider-routing'), null)
})

test('模型渠道的两处扩展共用一次设置读取，关闭后清理挂载，再打开读取新值', async t => {
  const source = await readFile(new URL('../tavern-plugin/src/client/features/provider-routing.js', import.meta.url), 'utf8')
  const dom = new JSDOM('<ul><li></li></ul>')
  t.after(() => dom.window.close())
  const { document, MutationObserver } = dom.window
  const factory = vm.runInNewContext(source + '\n;createProviderRoutingFeature', { document, MutationObserver })
  let reads = 0, current
  const { watchProviderEditor } = factory({ rpc: async method => {
    assert.equal(method, 'getTavernSettings')
    return ++reads
  } })
  const row = document.querySelector('li')
  const release = watchProviderEditor(row, value => { current = value })
  assert.equal(current, null)
  assert.equal(reads, 0)
  for (const n of [1, 2]) {
    row.innerHTML = '<div><details></details></div>'
    await Promise.resolve()
    const editor = current
    assert.equal(editor.parallelism.node.nextSibling, editor.routing.node)
    assert.deepEqual(await Promise.all([editor.readSettings(), editor.readSettings()]), [n, n])
    row.append(document.createElement('p'))
    await Promise.resolve()
    assert.equal(current, editor)
    if (n === 1) {
      row.replaceChildren()
      await Promise.resolve()
      assert.equal(current, null)
    } else release()
    assert.equal(editor.element.childElementCount, 1)
  }
  row.innerHTML = '<div><details></details></div>'
  await Promise.resolve()
  assert.equal(row.querySelectorAll('div').length, 1)
  assert.equal(reads, 2)
})
