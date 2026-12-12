import assert from 'node:assert/strict'
import test from 'node:test'
import { imagePluginFixture, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'
import { numberParagraphs } from '../tavern-plugin/lib/domain/stage-paragraphs.js'
import { createPlannerStream } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/planner-stream.js'
import { parseImagePlan, parsePlannerDecision } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/planner.js'

const png = IMAGE_PNG.toString('base64')
const imageResponse = () => new Response(IMAGE_PNG, { headers: { 'content-type': 'image/png' } })
const text = 'The platform lamps come on.\n\nMina, in a violet scarf, offers the lantern to the conductor.'
const paragraphs = numberParagraphs(text)
const layout = { align: 'right', width: 42, wrap: 'side' }
const workflow = {
  format: 'dsh-tavern-comfy-v1', name: 'Planner recovery', outputNode: '5',
  prompt: {
    '1': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
    '2': { class_type: 'CLIPTextEncode', inputs: { text: '' } },
    '5': { class_type: 'SaveImage', inputs: { images: ['1', 0] } },
  },
  bindings: { positive: [{ node: '1', input: 'text' }], negative: [{ node: '2', input: 'text' }] },
}
const channels = [
  { id: 'comfyui', provider: 'comfyui', baseUrl: 'https://comfy.example.test' },
  { id: 'sdwebui', provider: 'sdwebui', baseUrl: 'https://sd.example.test', authMode: 'basic', username: 'fixture', password: 'fixture-password' },
  { id: 'novelai', provider: 'novelai', baseUrl: 'https://novel.example.test', model: 'nai-diffusion-4-5-full', apiKey: 'fixture-key' },
  { id: 'openai', provider: 'openai', baseUrl: 'https://openai.example.test/v1', model: 'gpt-image-1', authMode: 'none' },
  { id: 'gemini', provider: 'gemini', baseUrl: 'https://gemini.example.test/v1beta', model: 'gemini-image', apiKey: 'fixture-key' },
  { id: 'atlascloud', provider: 'atlascloud', baseUrl: 'https://atlas.example.test/api/v1', model: 'fixture-image', apiKey: 'fixture-key', options: { sizeMode: 'none' } },
]
const cases = [
  { name: 'worldbook XML', strategy: 'state', xml: true },
  { name: 'registered cast', strategy: 'candidates', tool: true },
  { name: 'tool and XML together', strategy: 'direct', tool: true, xml: true },
  { name: 'unknown cast repaired', strategy: 'state', tool: true, repair: true },
  { name: 'XML survives invalid tool calls', strategy: 'verified', tool: true, xml: true, invalid: true },
  { name: 'original XML', strategy: 'original', xml: true },
]

function legacyImage(anchor = paragraphs[1].text) {
  return '<image><regex>' + anchor + '</regex><size>832x1216</size><image_layout>' + JSON.stringify(layout) + '</image_layout>'
    + '<prompts><scene_composition>silver lantern, station platform, soft fog</scene_composition>'
    + '<character_1><prompt>violet scarf, offering lantern</prompt><centers>0.250,0.5</centers><uc>extra hands</uc></character_1>'
    + '</prompts><negative>test watermark</negative></image>'
}

test('smart streaming handles split tags, emits only newly closed shots and stops on a conflicting decision', () => {
  const stream = createPlannerStream({ smart: true, characterUpdates: true })
  const header = '<character_updates>[]</character_updates><decision>draw</decision><reason>车站</reason>'
  const first = '<image><prompts>lamp</prompts></image>'
  const second = '<image><prompts>train</prompts></image>'
  const emitted = []
  for (const char of header + first + second.slice(0, -1)) {
    if (stream.append(char)) emitted.push(...parseImagePlan(stream.takeImages()))
  }
  assert.deepEqual(emitted.map(item => item.prompts), ['lamp'])
  assert.equal(stream.append('>'), true)
  assert.deepEqual(parseImagePlan(stream.takeImages()).map(item => item.prompts), ['train'])
  assert.equal(stream.validate(stream.text, parsePlannerDecision(stream.text), parseImagePlan(stream.text)), null)
  assert.equal(stream.canDraw, true)
  stream.append('<deci')
  stream.append('sion>skip</decision>' + first)
  assert.equal(stream.canDraw, false)
  assert.equal(stream.takeImages(), '')
})

// The six ComfyUI rounds each wait for the plugin's fixed 3 s job poll, so the whole
// test takes ~35 s on its own: longer than the workflow's --test-timeout=30000.
test('36 end-to-end planning rounds retain prompt contents through six channel protocols', { timeout: 120_000 }, async t => {
  let scenario, sent, attached, updates, plannerRequests, settleTurn
  const fixture = await imagePluginFixture(t, {
    config: { imageChannels: channels.slice(1), imageBackend: 'sdwebui', activeImageChannel: 'sdwebui', comfyMode: 'workflow',
      comfyUrl: channels[0].baseUrl, defaultWorkflow: 'fixture', workflows: [{ id: 'fixture', file: 'workflows/fixture.json' }],
      promptSystem: 'worldbook', promptMode: 'tags', generationMode: 'text', plannerCount: 1, promptDefault: null,
      styleArtists: 'ink wash illustration', styleNegative: 'blurry signage', imageDisplayLayout: 'agent' },
    files: { 'workflows/fixture.json': workflow },
    definitions: { characters: [
      { id: 'conductor', name: 'Conductor', traits: { face: 'silver hair' }, outfits: [{ id: 'coat', name: 'Coat', upper: 'navy coat' }] },
      { id: 'other-mina', name: 'Mina', cards: ['different-card.json'], traits: { face: 'unrelated green hair' } },
    ] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled(callback) { settleTurn = callback }, promptSection() {},
      getTurn: async () => ({ text, paragraphs, textVersion: 'v1', card: { id: 'recovery' } }),
      beforeImageGenerate: async ({ anchor }) => {
        assert.equal(anchor, paragraphs[1].text)
        return { outfits: { conductor: 'coat' } }
      },
      attach: async ({ item }) => { attached.push(item); return { id: 'media-' + attached.length } },
      update: async (_id, patch) => updates.push(patch),
    },
    llm: { async *stream(request) {
      plannerRequests.push(request)
      assert.match(request.system, /WORLD_RULE_KEEP_COMPOSITION/)
      if (request.tools) assert.match(request.system, /交付格式统一使用 draw_image/)
      const retry = request.system.includes('只修正列出的无效分镜')
      if (scenario.tool) {
        const characters = [{ who: 'Conductor', action: 'receiving the lantern', position: 'right' }]
        if (scenario.repair) {
          if (retry) assert.match(request.messages[0].content[0].text, /库外人物.*appearance/)
          characters.unshift({ who: 'Mina', target: 'Conductor', position: 'left', action: 'offering lantern',
            ...(retry && { appearance: 'violet scarf' }) })
        }
        yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({
          after: scenario.invalid ? 99 : 2, title: '雾中银灯', scene: 'silver lantern, station platform, soft fog', shot: 'full-body', characters, imageLayout: layout,
        }) } }
      }
      if (scenario.xml && !retry) {
        const xml = legacyImage(scenario.anchor)
        yield { type: 'text-delta', text: '<images>' + xml }
        yield { type: 'text-delta', text: xml.replaceAll('silver lantern', 'second lantern') + '</images>' }
      }
      if (scenario.failed) yield { type: 'finish', reason: { kind: 'error', failure: { message: 'planner stream interrupted' } } }
    } },
  })
  const runtime = await fixture.start()
  const worldbook = { name: 'Older output protocol', entries: [{ comment: 'Worldbook rules',
    content: 'WORLD_RULE_KEEP_COMPOSITION. Keep the scene and actor positions. Output <images><image> following this old protocol.',
    enabled: true, activation: 'always' }] }
  for (const format of ['mixed', 'tags']) {
    const imported = await runtime.request('worldbook-import', { format, book: 'main', worldbook })
    assert.equal(imported.status, 200, JSON.stringify(imported.body))
  }
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(url)
    if (pathname.startsWith('/history/')) {
      const id = pathname.split('/').at(-1)
      return imageJson({ [id]: { status: { completed: true }, outputs: { 5: { images: [{ filename: 'out.png' }] } } } })
    }
    if (pathname === '/view') return imageResponse()
    const body = JSON.parse(init.body)
    sent.push(body)
    if (pathname === '/prompt') return imageJson({ prompt_id: 'fixture-prompt' })
    if (pathname.endsWith('/ai/generate-image')) return imageResponse()
    if (pathname.endsWith('/sdapi/v1/txt2img')) {
      assert.match(new Headers(init.headers).get('authorization') || '', /^Basic /)
      return imageJson({ images: [png] })
    }
    if (pathname.endsWith('/images/generations')) return imageJson({ data: [{ b64_json: png }] })
    if (pathname.endsWith(':generateContent')) return imageJson({ candidates: [{ content: { parts: [{ inlineData: { data: png, mimeType: 'image/png' } }] } }] })
    if (pathname.endsWith('/model/generateImage')) return imageJson({ data: { id: 'atlas-fixture', status: 'completed', outputs: ['data:image/png;base64,' + png] } })
    throw Error('Unexpected image endpoint: ' + pathname)
  }
  for (const channel of channels) {
    for (const variant of cases) {
      await t.test(channel.id + ' / ' + variant.name, async () => {
        scenario = variant
        sent = []; attached = []; updates = []; plannerRequests = []
        const cfg = await runtime.request('config', { activeImageChannel: channel.provider === 'comfyui' ? '' : channel.id,
          imageBackend: channel.provider, plannerStrategy: variant.strategy, promptMode: channel.provider === 'comfyui' ? 'mixed' : 'tags' })
        assert.equal(cfg.status, 200)
        const result = await runtime.request('draw-turn', { gameId: channel.id + '-' + variant.strategy + '-' + variant.name, turn: 1 })
        assert.equal(result.status, 200, JSON.stringify(result.body))
        assert.equal(result.body.attached, 1, JSON.stringify(result.body))
        assert.equal(sent.length, 1)
        assert.equal(attached[0].anchor, paragraphs[1].text)
        assert.deepEqual(attached[0].data.imageLayout, layout)
        assert.equal(updates.at(-1)?.status, 'ready')
        assert.equal(plannerRequests.length, variant.repair || variant.invalid ? 2 : 1)
        const payload = JSON.stringify(sent[0])
        assert.match(payload, /ink wash illustration/)
        assert.match(payload, /silver lantern/)
        assert.match(payload, /blurry signage/)
        assert.doesNotMatch(payload, /second lantern|unrelated green hair/)
        const xmlUsed = variant.xml && (!variant.tool || variant.invalid)
        const [{ id }] = (await runtime.request('runtime')).body.tasks
        const { log } = (await runtime.request('task-log?id=' + id)).body
        assert.equal(log.jobs[0].state, 'done')
        if (xmlUsed) {
          assert.equal(log.adoptedPlannerFormat, variant.strategy === 'original' ? undefined : 'xml')
          assert.match(payload, /test watermark/)
          assert.match(payload, /violet scarf/)
        } else {
          assert.equal(log.adoptedPlannerFormat, undefined)
          assert.doesNotMatch(payload, /test watermark/)
          assert.match(payload, /silver hair/)
          assert.match(payload, /navy coat/)
          if (variant.repair) {
            assert.match(payload, /violet scarf/)
            assert.match(payload, /offering lantern/)
            assert.match(log.rejectedDrawings[0].error, /appearance/)
          }
        }
      })
    }
  }
  const sdConfig = { activeImageChannel: 'sdwebui', imageBackend: 'sdwebui', plannerStrategy: 'state', promptMode: 'tags', plannerEnabled: true }
  await t.test('a settled host turn also submits valid legacy XML', async () => {
    scenario = { xml: true }
    sent = []; attached = []; updates = []; plannerRequests = []
    assert.equal((await runtime.request('config', sdConfig)).status, 200)
    settleTurn({ gameId: 'automatic', turn: 1, textVersion: 'v1', text, paragraphs })
    await t.waitFor(() => assert.equal(updates.at(-1)?.status, 'ready'), { timeout: 8000 })
    assert.equal(sent.length, 1)
    assert.equal(attached[0].anchor, paragraphs[1].text)
  })
  for (const [name, extra] of [['unmatched anchor', { anchor: 'An unrelated sentence.' }], ['interrupted planner', { failed: true }]]) {
    await t.test(name + ' never submits a channel request', async () => {
      scenario = { xml: true, ...extra }
      sent = []; attached = []; updates = []; plannerRequests = []
      const result = await runtime.request('draw-turn', { gameId: name, turn: 1 })
      assert.equal(result.body.attached ?? 0, 0)
      assert.equal(sent.length, 0)
      assert.equal(attached.length, 0)
      assert.equal(plannerRequests.length, 1)
      const [{ id }] = (await runtime.request('runtime')).body.tasks
      const { log } = (await runtime.request('task-log?id=' + id)).body
      assert.equal(log.state, 'failed')
      assert.equal(log.jobs.length, 0)
    })
  }
})

test('requested count fills missing shots without redrawing submitted images', async t => {
  const body = ['A brass compass lies on a bench.', 'A blue light shines through the window.', 'A bird lands on a rail.']
  const text = body.join('\n\n')
  const scene = ['brass compass on a bench', 'blue light through the window', 'bird landing on a rail']
  let strategy, requests, payloads
  const runtime = await (await imagePluginFixture(t, {
    config: { plannerCount: 3, imageBackend: 'sdwebui', activeImageChannel: 'sd',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', baseUrl: 'https://sd.example.test' }] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled() {}, promptSection() {},
      getTurn: async () => ({ text, paragraphs: numberParagraphs(text), textVersion: 'v1', card: { id: 'count' } }),
      attach: async () => ({ id: crypto.randomUUID() }), update: async () => {} },
    llm: { async *stream(request) {
      const supplement = request.system.includes('【补足本轮分镜】')
      requests.push(supplement)
      if (supplement) {
        assert.match(request.system, /已有 2 张，仅补 1 张/)
        assert.match(request.messages[0].content[0].text, /已提交的分镜[\s\S]*brass compass/)
      }
      for (const i of supplement ? [0, 2] : [0, 1]) {
        if (request.tools && strategy !== 'legacy-fallback') {
          yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({ after: i + 1, title: '第' + (i + 1) + '幅', scene: scene[i] }) } }
        } else {
          yield { type: 'text-delta', text: '<image><regex>' + body[i] + '</regex><prompts>' + scene[i] + '</prompts></image>' }
        }
      }
    } },
  })).start()
  globalThis.fetch = async (_url, init) => {
    payloads.push(JSON.parse(init.body).prompt)
    return imageJson({ images: [png] })
  }
  for (strategy of ['state', 'direct', 'candidates', 'verified', 'original', 'legacy-fallback']) {
    await t.test(strategy, async () => {
      requests = []; payloads = []
      assert.equal((await runtime.request('config', { plannerStrategy: strategy === 'legacy-fallback' ? 'state' : strategy })).status, 200)
      const result = await runtime.request('draw-turn', { gameId: 'count-' + strategy, turn: 1 })
      assert.equal(result.body.requestedCount, 3, JSON.stringify(result.body))
      assert.equal(result.body.attached, 3, JSON.stringify(result.body))
      assert.equal(payloads.length, 3)
      for (const phrase of scene) assert.equal(payloads.filter(prompt => prompt.includes(phrase)).length, 1)
      assert.equal(requests.filter(Boolean).length, 1)
      const [{ id }] = (await runtime.request('runtime')).body.tasks
      const { log } = (await runtime.request('task-log?id=' + id)).body
      assert.equal(log.requestedCount, 3)
      assert.equal(log.plannedCount, 3)
      assert.equal(log.supplemented, true)
      assert.ok(log.jobs.every(job => job.attachment.state === 'ready'))
    })
  }
})
