import test from 'node:test'
import assert from 'node:assert/strict'
import { imagePluginFixture, IMAGE_PNG, imageJson } from './fixtures/image-plugin-runtime.mjs'
import { resolvePluginTextAnchors, segmentPluginText } from '../tavern-plugin/lib/domain/plugin-text-segments.js'
import { projectDisplayParts } from '../tavern-plugin/lib/domain/reply-presentation.js'
import { numberParagraphs } from '../tavern-plugin/lib/domain/stage-paragraphs.js'
import { compileDrawImage, exactTags, readDrawImage } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/draw-image.js'

test('手动正文配图按宿主段号挂载，两位人物按视角与服装分别发往渠道', async t => {
  const text = '雨停了。\n\n两人在月台相遇。'
  const paragraphs = numberParagraphs(text)
  const attached = [], updates = [], payloads = [], requests = []
  const definitions = { characters: [
    { id: 'a', name: '阿青', traits: { face: 'green eyes', faceBack: 'braided hair' }, outfits: [{ id: 'coat', name: '外套', upper: 'gold buttons', upperBack: 'blue hood', lower: 'black trousers', shoes: 'boots' }] },
    { id: 'b', name: '小雨', traits: { face: 'red hair' }, outfits: [{ id: 'dress', name: '长裙', upper: 'purple bodice' }] },
  ] }
  const call = { after: 2, title: '递伞', scene: '站台', shot: 'full-body', characters: [
    { who: '阿青', action: 'holding hands', back_view: true, target: '小雨' },
    { who: '小雨', action: 'smiling', outfit: 'white jacket' },
  ] }
  const runtime = await (await imagePluginFixture(t, { definitions,
    config: { plannerStrategy: 'director', plannerCount: 1, imageBackend: 'sdwebui', generationMode: 'text', promptMode: 'tags', activeImageChannel: 'sd', imageChannels: [
      { id: 'sd', provider: 'sdwebui', baseUrl: 'http://127.0.0.1:7860', name: 'fixture' },
    ] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled() {}, promptSection() {},
      getPlayerName: async () => '小雨',
      beforeImageGenerate: async () => ({ outfits: { a: 'coat', b: 'dress' } }),
      getTurn: async () => ({ text, paragraphs, textVersion: 'v1', card: { id: 'demo', name: 'demo' } }),
      attach: async entry => { attached.push(entry); return { id: 'm' } }, update: async (_id, patch) => updates.push(patch) },
    llm: { async *stream(args) {
      requests.push(args)
      if (args.tools) {
        const retry = args.system.includes('只修正列出的无效分镜')
        if (retry) assert.match(args.messages[0].content[0].text, /待修正的调用与校验错误[\s\S]*段号/)
        yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify(retry ? call : { ...call, after: 99 }) } }
      }
      else yield { type: 'text-delta', text: '["station platform"]' }
    } },
  })).start()
  globalThis.fetch = async (_url, init) => { payloads.push(JSON.parse(init.body)); return imageJson({ images: [IMAGE_PNG.toString('base64')] }) }
  const res = await runtime.request('draw-turn', { gameId: 'g', turn: 1, instruction: '画月台的一刻' })
  assert.equal(res.status, 200)
  assert.match(requests[0].system, /小雨\n  玩家角色/)
  assert.match(requests[0].system, /辨认特征：red hair/)
  assert.equal(requests[0].toolChoice, 'auto')
  assert.match(requests[0].messages[0].content[0].text, /\[2\] 两人在月台相遇/)
  assert.equal(attached[0]?.item.anchor, paragraphs[1].text, JSON.stringify(res.body))
  assert.deepEqual(attached[0].item.anchorPoint, { para: 2, ...paragraphs[1].point })
  assert.equal(requests.filter(request => request.tools).length, 2)
  assert.equal(updates.at(-1)?.status, 'ready', JSON.stringify(res.body))
  assert.equal(payloads.length, 1)
  const [scene, a, b] = payloads[0].prompt.split(' BREAK ')
  assert.match(scene, /station platform/)
  assert.match(a, /braided hair.*blue hood.*black trousers.*boots/)
  assert.doesNotMatch(a, /green eyes|gold buttons|white jacket/)
  assert.match(b, /red hair.*white jacket/)
  assert.doesNotMatch(b, /purple bodice|blue hood/)
  const [{ id: taskId }] = (await runtime.request('runtime')).body.tasks
  const { log } = (await runtime.request('task-log?id=' + taskId)).body
  assert.equal(log.state, 'done')
  assert.equal(log.toolCalls, 2)
  assert.match(log.rejectedDrawings[0].error, /段号/)
  assert.match(log.jobs[0].plannerInput, /站台/)
  assert.equal(log.jobs[0].positive, payloads[0].prompt)
  assert.equal(log.jobs[0].attachment.state, 'ready')
  globalThis.fetch = async () => new Response('测试渠道额度已用尽', { status: 400 })
  await runtime.request('draw-turn', { gameId: 'g', turn: 1, instruction: '再画一张月台' })
  const [{ id: failedTaskId }] = (await runtime.request('runtime')).body.tasks
  assert.notEqual(failedTaskId, taskId)
  const { log: failedLog } = (await runtime.request('task-log?id=' + failedTaskId)).body
  assert.equal(failedLog.jobs[0].state, 'failed')
  assert.match(failedLog.jobs[0].error, /400|额度/)
  assert.equal(failedLog.jobs[0].attachment.state, 'failed')
})

test('工具入口校验人物、段号，并在同人内保留部分重合的标签', () => {
  const paragraphs = [{ para: 1, text: 'test' }]
  const read = input => readDrawImage({ title: '屋外', scene: 'outdoors', after: 1, ...input }, paragraphs, { characters: [] })
  assert.throws(() => read({ after: 2 }), /段号/)
  assert.throws(() => read({ characters: [{ who: 'unknown', action: 'wave' }] }), /路人/)
  const person = { who: '路人：blue eyes', action: 'waves' }
  assert.deepEqual(read({ shot: '', characters: [{ ...person, target: '  ' }] }), read({ characters: [person] }))
  assert.throws(() => read({ characters: [{ ...person, action: '' }] }), /action/)
  assert.throws(() => read({ characters: [{ ...person, target: 'unknown' }] }), /target/)
  assert.equal(read({ characters: [{ who: '路人：blue eyes', action: 'waves' }] }).people[0].extra, 'blue eyes')
  assert.equal(exactTags(['robe, white robe, (ROBE:1.2), <lora:Ink:0.6>, <lora:ink:1>']), 'robe, white robe, <lora:Ink:0.6>')
})

test('双人牵手使用 NovelAI 的角色标记，同一规划切到中文渠道后保留位置和动作', async () => {
  const plan = readDrawImage({ after: 1, title: '月台', scene: '月台', characters: [
    { who: '路人：blue hair', action: '牵手', target: '路人：red hair', position: 'left' },
    { who: '路人：red hair', action: '微笑', position: 'right' },
  ] }, [{ para: 1, text: '两人相会。' }], { characters: [] })
  const nai = await compileDrawImage(plan, {}, { mode: 'tags', backend: 'novelai', acceptsChinese: false,
    translate: async () => new Map([['牵手', 'holding hands'], ['微笑', 'smiling'], ['月台', 'station platform']]) })
  assert.match(nai.characters[0].prompt, /source#holding hands/)
  assert.match(nai.characters[1].prompt, /target#holding hands/)
  assert.deepEqual(nai.characters.map(c => c.centers), ['0.250,0.5', '0.750,0.5'])
  const prose = await compileDrawImage(plan, {}, { mode: 'natural', backend: 'openai', acceptsChinese: true })
  assert.match(prose.prompts, /全身。2人入镜。月台/)
  assert.match(prose.characters[0].prompt, /画面左侧.*牵手.*画面右侧/)
  assert.match(prose.characters[1].prompt, /画面右侧.*微笑/)
})

test('自适应试写按自定义渠道的协议绑定人物、动作对象和参考图，区分同侧人物', async t => {
  let system
  const characters = [
    { who: '甲', position: 'left', action: '递出一把红伞', target: '乙' },
    { who: '乙', position: 'right', action: '伸手接伞' },
  ]
  const runtime = await (await imagePluginFixture(t, {
    config: { plannerStrategy: 'adaptive', promptSystem: 'workbench', promptDefault: null, promptMode: 'auto',
      imageBackend: 'custom', activeImageChannel: 'relay', generationMode: 'reference',
      imageChannels: [{ id: 'relay', provider: 'custom', name: '生图', baseUrl: 'https://relay.example.test', options: { apiProtocol: 'qwen' } }] },
    definitions: { characters: [
      { id: 'a', name: '甲', referenceImage: { id: 'a'.repeat(64), mediaType: 'image/png', byteLength: 128 } },
      { id: 'b', name: '乙' },
    ] },
    llm: { async *stream(request) {
      system = request.system
      yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image',
        arguments: JSON.stringify({ after: 1, title: '递伞', scene: '站台', characters }) } }
    } },
  })).start()
  const trial = async text => {
    const res = await runtime.request('prompt-plan', { text, generationMode: 'reference', target: { kind: 'channel', id: 'relay' } })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return res.body.plans[0]
  }
  const first = await trial('甲向右边的乙递出一把红伞。')
  assert.match(system, /连贯自然短句/)
  assert.match(system, /参考图模式规划规则.*?\n.*?target/)
  assert.doesNotMatch(system, /<subjects>JSON数组/)
  assert.equal(first.promptStrategy, 'binding')
  assert.deepEqual(first.subjects, [{ characterId: 'a' }, { characterId: 'b' }])
  assert.match(first.characters[0].prompt, /画面左侧：甲，递出一把红伞.*画面右侧/)
  assert.doesNotMatch(first.characters[1].prompt, /红伞|互动来自/)
  characters[1].position = 'left'
  const second = await trial('站台左侧的甲向身边的乙递伞。')
  assert.match(second.characters[0].prompt, /左侧的第1人.*左侧的第2人/)
  assert.match(second.characters[1].prompt, /左侧的第2人.*伸手接伞/)
})

test('导演试写在共享动作里只描述一次道具，角色分栏保留各自动作，切换方案恢复原工具', async t => {
  const requests = []
  const drawing = { after: 1, title: '递杯', scene: '雨天的咖啡馆', shot: 'upper-body', characters: [
    { who: '顾客', appearance: '穿白毛衣的女子', position: 'left', action: '', target: '' },
    { who: '店员', appearance: '系蓝围裙的男子', position: 'right', target: '顾客', action: '递出黄杯' },
  ] }
  const runtime = await (await imagePluginFixture(t, {
    config: { plannerStrategy: 'director', storyImageAgentEnabled: true, promptDefault: null, promptSystem: 'workbench',
      imageBackend: 'qwen', activeImageChannel: 'q', imageChannels: [{ id: 'q', provider: 'qwen', baseUrl: 'https://example.test' }] },
    llm: { async *stream(request) {
      requests.push(request)
      const fields = request.tools.find(tool => tool.name === 'draw_image').parameters.properties
      const extra = fields.interaction
        ? { composition: '侧面构图，桌沿在前景', interaction: '右侧男子微微前倾，把一只黄杯递向左侧女子伸出的双手' }
        : { characters: [{ ...drawing.characters[0], action: '伸出双手' }, drawing.characters[1]] }
      yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({ ...drawing, ...extra }) } }
    } },
  })).start()
  const input = { text: '男店员把黄杯递给女顾客。' }
  const trial = await runtime.request('prompt-plan', input)
  assert.equal(trial.status, 200, JSON.stringify(trial.body))
  assert.equal(requests.length, 1)
  assert.ok(requests[0].tools.some(tool => tool.name === 'find_image_assets'))
  assert.match(requests[0].system, /交接写法示例/)
  assert.doesNotMatch(requests[0].system, /施动者 action 写清物件/)
  const plan = trial.body.plans[0]
  const preview = await runtime.request('prompt-preview', { text: plan.prompts, characters: plan.characters, drawImage: true })
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  const prompt = preview.body.result.positive
  assert.equal(prompt.match(/黄杯/g)?.length, 1)
  assert.match(prompt, /侧面构图.*右侧男子微微前倾，把一只黄杯递向左侧女子/)
  assert.match(prompt, /左侧.*白毛衣/)
  assert.match(prompt, /右侧.*蓝围裙/)
  assert.doesNotMatch(prompt, /动作对象|互动来自|target/)
  await runtime.request('config', { plannerStrategy: 'state' })
  const standard = await runtime.request('prompt-plan', input)
  assert.equal(standard.body.cached, false)
  assert.equal(requests[1].tools.find(tool => tool.name === 'draw_image').parameters.properties.interaction, undefined)
  assert.match(standard.body.plans[0].characters[1].prompt, /动作对象/)
  const withoutLookup = await runtime.request('prompt-plan', { ...input, agent: false })
  assert.equal(withoutLookup.body.cached, false)
  assert.equal(requests[2].tools.some(tool => tool.name === 'find_image_assets'), false)
})

test('导演构图和互动参与翻译，保留 NovelAI 双向标记与角色定位', async () => {
  const read = characters => readDrawImage({ after: 1, title: '重逢', scene: 'station', composition: '侧面视角',
    interaction: '两人牵手', characters }, [{ para: 1, text: '站台重逢' }], {}, { plannerStrategy: 'director' })
  const pair = [
    { who: '甲', appearance: 'blue hair', action: 'smiling', target: '乙', position: 'left' },
    { who: '乙', appearance: 'red hair', action: 'blushing', target: '甲', position: 'right' },
  ]
  assert.throws(() => read(pair.slice(0, 1)), /至少两名/)
  const plan = read(pair)
  const params = { strategy: 'director', acceptsChinese: false, translate: async phrases => {
    assert.deepEqual(phrases, ['侧面视角', '两人牵手'])
    return new Map([['侧面视角', 'side view'], ['两人牵手', 'holding hands']])
  } }
  const native = await compileDrawImage(plan, {}, { ...params, mode: 'tags', backend: 'novelai' })
  assert.match(native.prompts, /side view/)
  assert.deepEqual(native.characters.map(c => c.centers), ['0.250,0.5', '0.750,0.5'])
  for (const person of native.characters) assert.match(person.prompt, /mutual#holding hands/)
  const mixed = await compileDrawImage(plan, {}, { ...params, mode: 'mixed', backend: 'anima' })
  assert.match(mixed.prompts, /side view\. holding hands/)
  for (const person of mixed.characters) assert.doesNotMatch(person.prompt, /mutual#|toward|holding hands/)
  const defs = { characters: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }] }
  const pass = readDrawImage({ after: 1, title: '递票', scene: 'station', interaction: 'one ticket, handover',
    characters: [{ who: '甲', target: '乙' }, { who: '乙' }] }, [{ para: 1, text: '递票' }], defs, { plannerStrategy: 'director' })
  const emptyTraits = await compileDrawImage(pass, defs, { strategy: 'director', mode: 'tags', backend: 'novelai',
    outfitsFor: () => [], characterTags: () => ({ tags: [], negative: [] }) })
  assert.match(emptyTraits.characters[0].prompt, /toward subject 2/)
  assert.match(emptyTraits.characters[1].prompt, /subject 2, right/)
})

test('自适应单人标签区分 NovelAI 原生角色和聊天协议，空景沿用标准构图', async () => {
  const read = characters => readDrawImage({ after: 1, title: '夜班', scene: 'station', characters },
    [{ para: 1, text: '站台' }], {})
  const plan = read([{ who: '路人：blue cap', action: 'waving', position: 'right' }])
  const compile = (plan, backend) => compileDrawImage(plan, {}, { strategy: 'adaptive', mode: 'tags', backend })
  const native = await compile(plan, 'novelai')
  assert.equal(native.characters[0].prompt, 'waving, blue cap')
  assert.equal(native.characters[0].centers, '0.750,0.5')
  assert.equal((await compile(plan, 'chat')).characters[0].prompt, 'subject 1, right, blue cap, waving')
  assert.equal((await compile(read([]), 'novelai')).prompts, 'wide shot, no humans, station')
})

test('试写切换规划方案，按人物保留遮挡、脱下的衣物与成人资料', async t => {
  let current, system
  const runtime = await (await imagePluginFixture(t, {
    config: { promptSystem: 'workbench', promptDefault: null, imageBackend: 'sdwebui', activeImageChannel: 'sd', promptMode: 'tags',
      traitMode: 'auto', imageChannels: [{ id: 'sd', provider: 'sdwebui', name: 'SD', baseUrl: 'http://127.0.0.1:7860' }] },
    definitions: { characters: [
      { id: 'a', name: '甲', imageDetails: [{ name: 'detail', text: 'body detail', useForImage: true }],
        traits: { faceBack: 'short hair', bodyNSFWBack: 'back mark' }, outfits: [{ id: 'r', name: '浴袍', upper: 'white bathrobe' }] },
      { id: 'b', name: '乙', outfits: [{ id: 'u', name: '制服', upper: 'blue uniform' }] },
    ] },
    llm: { async *stream(args) {
      assert.ok(args.tools, '纯英文分镜意外发起翻译')
      system = args.system
      yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({
        after: 1, title: '更衣', scene: 'changing room', shot: 'wide', characters: [
          { who: '甲', action: 'bathrobe already removed', back_view: true, ...current }, { who: '乙', action: 'folding towels' },
        ],
      }) } }
    } },
  })).start()
  for (const [strategy, instruction, extra] of [
    ['state', '按段追踪', { visibility: 'head-only' }],
    ['binding', '逐人绑定', {}],
    ['motion', '接触点', {}],
    ['staging', '前后景', {}],
    ['direct', '直接选定', { outfit: 'none' }],
    ['candidates', '比较两个', {}],
  ]) {
    current = extra
    assert.equal((await runtime.request('config', { plannerStrategy: strategy })).status, 200)
    assert.equal((await runtime.request('state')).body.config.plannerStrategy, strategy)
    const res = await runtime.request('prompt-plan', { text: 'Two adults in a changing room.', target: { kind: 'channel', id: 'sd' } })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    assert.equal(res.body.cached, false)
    assert.ok(system.includes(instruction))
    const [first, second] = res.body.plans[0].characters
    assert.doesNotMatch(first.prompt, /white bathrobe/)
    assert.match(second.prompt, /blue uniform/)
    if (strategy === 'motion') assert.match(second.prompt, /folding towels.*blue uniform/)
    if (strategy === 'binding') assert.match(second.prompt, /blue uniform.*right.*folding towels/)
    if (strategy === 'staging') assert.equal(res.body.plans[0].prompts, '2 people, changing room, wide shot')
    if (extra.visibility) {
      assert.match(first.prompt, /short hair/)
      assert.doesNotMatch(first.prompt, /body detail|back mark|unclothed/)
    }
    if (extra.outfit) assert.match(first.prompt, /back mark.*unclothed/)
  }
})

test('常规原版试写和正文配图使用原文和 XML，首张能流式提交', async t => {
  const text = '雨停后，月台上的蓝灯亮了。\n\n一列红色火车驶进站台。'
  const paragraphs = numberParagraphs(text)
  const requests = [], payloads = [], attached = []
  const release = Promise.withResolvers()
  const image = (anchor, prompt) => ({ type: 'text-delta',
    text: '<image><regex>' + anchor + '</regex><title>月台</title><prompts>' + prompt + '</prompts></image>' })
  const fixture = await imagePluginFixture(t, {
    config: { plannerCount: 2, imageBackend: 'sdwebui', activeImageChannel: 'sd', generationMode: 'text', promptMode: 'tags',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', name: 'SD', baseUrl: 'https://sd.example.test' }] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled() {}, promptSection() {},
      getTurn: async () => ({ text, paragraphs, textVersion: 'v1', card: { id: 'demo' } }),
      attach: async ({ item }) => { attached.push(item); return { id: 'media-' + attached.length } }, update: async () => {} },
    llm: { async *stream(request) {
      requests.push(request)
      assert.equal(request.tools, undefined)
      assert.match(request.system, /<image>/)
      assert.doesNotMatch(request.system, /draw_image|按段追踪|锁定所选段落|第二轮分镜复核/)
      assert.ok(request.messages[0].content[0].text.startsWith(text))
      yield image(paragraphs[0].text, 'empty platform, blue lantern')
      if (requests.length > 1) {
        await release.promise
        yield image(paragraphs[1].text, 'red train arriving')
      }
    } },
  })
  const runtime = await fixture.start()
  const defaults = (await runtime.request('state')).body.config
  assert.equal(defaults.plannerStrategy, 'original')
  assert.equal(defaults.storyImageAgentEnabled, false)
  assert.equal((await runtime.request('config', { plannerStrategy: 'original', storyImageAgentEnabled: false })).status, 200)
  assert.equal((await fixture.read('config.json')).plannerStrategy, 'original')
  const trial = await runtime.request('prompt-plan', { text, agent: true })
  assert.equal(trial.status, 200, JSON.stringify(trial.body))
  assert.equal(trial.body.plans[0].prompts, 'empty platform, blue lantern')
  assert.equal(trial.body.plans[0].mount, paragraphs[0].text)
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://sd.example.test/sdapi/v1/txt2img')
    payloads.push(JSON.parse(init.body))
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  const pending = runtime.request('draw-turn', { gameId: 'g', turn: 1, instruction: '各画一张' })
  try {
    await t.waitFor(() => assert.equal(payloads.length, 1), { timeout: 5000 })
    assert.match(payloads[0].prompt, /empty platform, blue lantern/)
  } finally { release.resolve() }
  const result = await pending
  assert.equal(result.status, 200)
  assert.equal(result.body.attached, 2, JSON.stringify(result.body))
  assert.deepEqual(attached.map(item => item.anchor), paragraphs.map(item => item.text))
  assert.equal(requests.length, 2)
})

test('正文 Agent 合并规划布局与画面，生成分辨率单独生效', async t => {
  const text = '车窗映出了远处的灯。'
  const paragraphs = numberParagraphs(text)
  const attached = [], requests = [], payloads = []
  let imageLayout = { align: 'right', width: 42, wrap: 'auto' }
  const fixture = await imagePluginFixture(t, {
    config: { plannerStrategy: 'director', plannerCount: 1, imageBackend: 'sdwebui', activeImageChannel: 'sd', generationMode: 'text', promptMode: 'tags',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', name: 'SD', baseUrl: 'https://sd.example.test', options: { size: '768x768' } }] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled() {}, promptSection() {},
      getTurn: async () => ({ text, paragraphs, textVersion: 'v1', card: { id: 'demo' } }),
      attach: async ({ item }) => { attached.push(item); return { id: 'media-' + attached.length } }, update: async () => {} },
    llm: { async *stream(request) {
      requests.push(request)
      if (request.tools) {
        const enabled = Object.hasOwn(request.tools[0].parameters.properties, 'imageLayout')
        assert.equal(request.system.includes('先看整轮，再给每张图安排阅读作用'), enabled)
        if (enabled) {
          assert.ok(request.tools[0].parameters.required.includes('imageLayout'))
          assert.ok(request.tools[0].parameters.properties.imageLayout.properties.wrap.enum.includes('auto'))
        }
        const scene = 'station lights through a train window, signal on the left'
        const shot = { after: 1, title: '画面', scene: enabled ? scene + '\n正文排版：靠右，文字环绕\nimageLayout: ' + JSON.stringify({ align: 'right', width: 42, wrap: 'auto' }) : scene, ...(enabled && { imageLayout }) }
        yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify(shot) } }
      } else {
        assert.match(request.system, /<image_layout>/)
        yield { type: 'text-delta', text: '<image><regex>' + text + '</regex><prompts><scene_composition>station lights through a train window, signal on the left\n挂载位置：第 1 段之后\n<image_layout>' + JSON.stringify(imageLayout)
          + '</image_layout></scene_composition></prompts><negative_prompt>blurry<regex>anchor only</regex></negative_prompt></image>' }
      }
    } },
  })
  const runtime = await fixture.start()
  const draw = async id => {
    const result = await runtime.request('draw-turn', { gameId: id, turn: 1, instruction: '画车窗外的灯' })
    assert.equal(result.status, 200)
    assert.equal(result.body.attached, 1, JSON.stringify(result.body))
    return attached.at(-1)
  }
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://sd.example.test/sdapi/v1/txt2img')
    payloads.push(JSON.parse(init.body))
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  const defaults = (await runtime.request('state')).body.config
  assert.equal(defaults.imageDisplayLayout, 'manual')
  assert.equal(defaults.imageDisplayAlign, 'center')
  assert.equal(defaults.imageDisplayWrap, false)
  assert.equal((await draw('manual')).data.imageLayout, undefined)
  const display = { imageDisplayLayout: 'agent', imageDisplayAlign: 'custom', imageDisplayOffset: 27, imageDisplayWrap: true, imageDisplayPosition: 'inline', imageDisplayWidth: 500 }
  assert.equal((await runtime.request('config', display)).status, 200)
  const saved = await fixture.read('config.json')
  for (const [key, value] of Object.entries(display)) assert.equal(saved[key], value)
  const planned = await draw('agent')
  assert.deepEqual(planned.data.imageLayout, imageLayout)
  assert.equal(planned.anchor, text)
  imageLayout = { align: 'right', width: 140 }
  assert.equal((await draw('invalid')).data.imageLayout, undefined)
  assert.equal((await runtime.request('config', { plannerStrategy: 'original', imageDisplayAgentNotes: '保留宽阔的画面节奏', imageStoryResolution: '832×1216' })).status, 200)
  imageLayout = { align: 'center', width: 28, wrap: 'both' }
  assert.deepEqual((await draw('original')).data.imageLayout, imageLayout)
  assert.match(requests.at(-1).system,/保留宽阔的画面节奏/)
  assert.match(requests.at(-1).system,/首次完整出现的自然段末/)
  assert.match(requests.at(-1).system,/832x1216/)
  assert.match(requests.at(-1).system,/center \+ both/)
  assert.equal(requests.length, 4, '每轮沿用已有的规划调用')
  assert.equal(payloads.length, 4)
  assert.ok(payloads.slice(0,3).every(body => body.width === payloads[0].width && body.height === payloads[0].height))
  assert.deepEqual([payloads.at(-1).width,payloads.at(-1).height],[832,1216])
  for (const body of payloads) {
    assert.match(body.prompt, /station lights through a train window, signal on the left/)
    assert.doesNotMatch(JSON.stringify(body), /image[_-]?layout|保留宽阔|正文排版|文字环绕|挂载位置|第 1 段之后|anchor only/i)
  }
  assert.match(payloads.at(-1).negative_prompt, /blurry/)
  assert.equal((await runtime.request('config', { imageStoryResolution: '1216x832', negativePromptEnabled: false })).status, 200)
  await draw('negative-off')
  assert.match(requests.at(-1).system, /已关闭负面提示词/)
  assert.deepEqual([payloads.at(-1).width, payloads.at(-1).height], [1216, 832])
  assert.equal(payloads.at(-1).negative_prompt, '')
})

test('点击配图等待正文后仍重新规划，成功时替换旧锚点的图', async t => {
  const text = '月台空了。\n\n远处的车灯穿过雾气。'
  const paragraphs = numberParagraphs(text)
  const imageLayout = { align: 'left', width: 32, wrap: 'auto' }
  const kind = 'dsh-tavern-image/image'
  const old = { id: 'old', kind, status: 'ready', textVersion: 'v1', anchor: paragraphs[0].text, attachment: {}, data: { jobId: 'old' } }
  const unrelated = [{ ...old, id: 'previous-version', textVersion: 'v0' }, { ...old, id: 'stage', kind: 'stage/cg' }]
  const media = new Map([old, ...unrelated].map(item => [item.id, item]))
  let turnReads = 0, plans = 0
  const changes = []
  const fixture = await imagePluginFixture(t, {
    config: { plannerStrategy: 'director', plannerEnabled: true, plannerCount: 1, imageDisplayLayout: 'agent', imageBackend: 'sdwebui', activeImageChannel: 'sd',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', baseUrl: 'https://sd.example.test' }] },
    tavern: { apiVersion: 5, onTurnSettled() {}, promptSection() {},
      list: async () => [...media.values()],
      getTurn: async () => ++turnReads === 1 ? null : { text, paragraphs, textVersion: 'v1', card: { id: 'demo' } },
      attach: async ({ item }) => { const next = { ...item, id: 'new', turn: 1, textVersion: 'v1' }; media.set(next.id, next); return next },
      update: async (id, patch) => { Object.assign(media.get(id), patch); if (patch.status === 'ready') changes.push('ready') },
      remove: async id => { changes.push(id); return media.delete(id) } },
    llm: { async *stream(request) {
      plans++
      assert.ok(request.tools[0].parameters.properties.imageLayout)
      yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({
        after: 2, title: '雾中车灯', scene: 'train headlights shining through mist', imageLayout,
      }) } }
    } },
  })
  const runtime = await fixture.start()
  globalThis.fetch = async () => imageJson({ images: [IMAGE_PNG.toString('base64')] })
  const result = await runtime.request('draw-turn', { gameId: 'g', turn: 1 })
  assert.equal(result.status, 200)
  assert.equal(result.body.attached, 1, JSON.stringify(result.body))
  assert.equal(plans, 1)
  assert.deepEqual(changes, ['ready', 'old'])
  assert.deepEqual(media.get('new').data.imageLayout, imageLayout)
  assert.equal(media.get('new').anchor, paragraphs[1].text)
  const lookup = await runtime.request('media-prompt?gameId=g&turn=1&mediaId=new')
  assert.equal(lookup.status, 200)
  assert.deepEqual(lookup.body.context, { gameId: 'g', turn: 1, textVersion: 'v1', mediaId: 'new', jobId: media.get('new').data.jobId })
  const detail = await runtime.request('job-detail?id=' + lookup.body.context.jobId)
  assert.match(detail.body.job.plannerInput, /train headlights shining through mist/)
  assert.match(detail.body.job.submittedPrompt, /train headlights shining through mist/)
  for (const item of unrelated) assert.ok(media.has(item.id))
})

test('主页指定的生图渠道同时用于正文和试用，模板仍参与提示词生成', async t => {
  const text = 'A lantern glows on an empty platform.'
  const urls = []
  const fixture = await imagePluginFixture(t, {
    config: { plannerStrategy: 'director', promptSystem: 'workbench', imageBackend: 'sdwebui', activeImageChannel: 'home', promptMode: 'tags',
      activePromptPreset: 'bound-story', promptPresets: [{ id: 'bound-story', name: '绑定渠道的模板', enabled: true,
        structure: { version: 1, format: 'tags', targets: [{ kind: 'channel', id: 'bound' }], blocks: [
          { id: 'home-test-output', kind: 'style', title: '画面风格', text: 'ink illustration', source: 'manual', enabled: true },
        ] } }],
      imageChannels: ['home', 'bound'].map(id => ({ id, provider: 'sdwebui', name: id, baseUrl: 'https://' + id + '.example.test' })) },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled() {}, promptSection() {},
      getTurn: async () => ({ text, paragraphs: numberParagraphs(text), textVersion: 'v1', card: { id: 'demo' } }),
      attach: async () => ({ id: 'media' }), update: async () => {} },
    llm: { async *stream() {
      yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({ after: 1, title: '空站台', scene: 'lantern on an empty platform' }) } }
    } },
  })
  const runtime = await fixture.start()
  globalThis.fetch = async (url, init) => {
    urls.push({ url: new URL(url).hostname, prompt: JSON.parse(init.body).prompt })
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  const draw = async gameId => {
    const result = await runtime.request('draw-turn', { gameId, turn: 1, instruction: 'Illustrate the platform.' })
    assert.equal(result.body.attached, 1, JSON.stringify(result.body))
  }
  await draw('follow-template')
  assert.equal(urls.at(-1).url, 'bound.example.test')
  const follow = { text, usage: 'story', storyTarget: true }
  const bound = await runtime.request('prompt-preview', follow)
  const trial = await runtime.request('prompt-tryout', { ...follow, token: bound.body.result.token, requestId: 'c'.repeat(32) })
  assert.equal(trial.status, 200, JSON.stringify(trial.body))
  await t.waitFor(() => assert.equal(urls.length, 2))
  assert.equal(urls.at(-1).url, 'bound.example.test')
  const saved = await runtime.request('config', { storyImageTargetOverride: true })
  assert.equal(saved.body.state.config.storyImageTargetOverride, true)
  await draw('explicit-channel')
  assert.equal(urls.at(-1).url, 'home.example.test')

  const input = { text, usage: 'story', storyTarget: true, target: { kind: 'channel', id: 'home' } }
  const preview = await runtime.request('prompt-preview', input)
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  const result = await runtime.request('prompt-tryout', { ...input, token: preview.body.result.token, requestId: 'd'.repeat(32) })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  await t.waitFor(() => assert.equal(urls.length, 4))
  assert.equal(urls.at(-1).url, 'home.example.test')
  assert.match(urls.at(-1).prompt, /ink illustration/)
})

test('后台规划使用场景词条，前台不注册查询工具', async t => {
  const requests = [], tools = new Map()
  const disabled = { id: 'builtin-visual-2-3', title: '月光', group: '光线', enabled: false, content: 'unused', any: ['月光'] }
  const guidance = { id: 'custom-light', title: '雨夜灯光', group: '光线', content: 'amber lamp reflected in puddles',
    any: ['雨夜'], all: ['车站'], exclude: ['白天'] }
  const direct = { id: 'custom-negative', title: '不要灯', group: '光线', content: 'do not add any lamps', injection: 'negative', any: ['车站'] }
  const fixture = await imagePluginFixture(t, {
    config: { plannerStrategy: 'director', promptSystem: 'worldbook', promptEntries: [disabled, guidance, direct] },
    tavern: { toolModes() {} },
    tools: { register(tool) { tools.set(tool.name, tool); return () => tools.delete(tool.name) } },
    llm: { async *stream(request) {
      requests.push(request)
      yield { type: 'text-delta', text: '<image><regex>雨夜的车站。</regex><prompts>train station</prompts></image>' }
    } },
  })
  const runtime = await fixture.start()
  assert.equal(tools.has('find_image_scene_terms'), false)
  const result = await runtime.request('prompt-plan', { text: '雨夜的车站。月光照在站台上。' })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  assert.ok(result.body.sceneTerms.some(entry => entry.title === '车站'))
  assert.ok(result.body.sceneTerms.some(entry => entry.id === guidance.id))
  assert.ok(!result.body.sceneTerms.some(entry => [disabled.id, direct.id].includes(entry.id)))
  assert.match(requests.at(-1).system, /amber lamp reflected in puddles/)
  assert.doesNotMatch(requests.at(-1).system, /do not add any lamps/)
  const excluded = await runtime.request('prompt-plan', { text: '雨夜的车站。想象白天的站台。' })
  assert.ok(!excluded.body.sceneTerms.some(entry => entry.id === guidance.id))
  await runtime.request('config', { plannerStrategy: 'original' })
  const original = await runtime.request('prompt-plan', { text: '雨夜的车站。月光照在站台上。' })
  assert.deepEqual(original.body.sceneTerms, [])
  assert.doesNotMatch(requests.at(-1).system, /amber lamp reflected in puddles/)
})

test('双轮复核通过试写接入，段位改动时保留初稿', async t => {
  let nextAnchor = 1
  const requests = []
  const text = 'The platform is lit by a blue lamp.\n\nA red train pulls in.'
  const runtime = await (await imagePluginFixture(t, {
    config: { plannerStrategy: 'verified', generationMode: 'text', promptMode: 'tags' },
    llm: { async *stream(request) {
      requests.push(request)
      const review = request.system.includes('第二轮分镜复核')
      assert.ok(request.tools?.some(tool => tool.name === 'draw_image'))
      if (review) assert.match(JSON.stringify(request.messages), /platform at night/)
      yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image',
        arguments: JSON.stringify({ after: review ? nextAnchor : 1, shot: 'wide',
          title: '月台蓝灯', scene: review ? 'blue lamp on the platform' : 'platform at night' }) } }
    } },
  })).start()
  const state = (await runtime.request('state')).body
  assert.deepEqual(state.config.plannerStrategies.map(item => item.id), ['original', 'director', 'candidates'])
  assert.equal(state.config.plannerStrategy, 'verified')
  assert.match(state.config.legacyPlannerStrategyLabel, /双轮分镜复核/)
  const review = await runtime.request('prompt-plan', { text })
  assert.equal(review.status, 200, JSON.stringify(review.body))
  assert.match(review.body.plans[0].prompts, /blue lamp on the platform/)

  nextAnchor = 2
  const fallback = await runtime.request('prompt-plan', { text: text + ' Its doors stay closed.' })
  assert.equal(fallback.status, 200, JSON.stringify(fallback.body))
  assert.match(fallback.body.plans[0].prompts, /platform at night/)
  assert.equal(fallback.body.plans[0].after, 1)
  assert.equal(requests.length, 4)
})

test('重复和单字台词按段号放图，相邻对白和嵌入 HTML 保留正文位置', () => {
  const dialogue = '@bubble:lin|林||[走吧。]'
  const text = ['嗯。', dialogue + '\n@bubble:xia|夏||[好的。]', '<div>插入内容</div>', '嗯。', '好'].join('\n\n')
  const parts = projectDisplayParts(text).parts
  const paragraphs = numberParagraphs(text)
  assert.deepEqual(paragraphs.map(p => p.text), ['嗯。', dialogue, '@bubble:xia|夏||[好的。]', '嗯。', '好'])
  for (const after of [2, 4, 5]) {
    const { mount, anchorPoint } = readDrawImage({ after, title: '安静的房间', scene: 'quiet room' }, paragraphs, {})
    const hits = parts.flatMap((part, index) => {
      if (part.kind !== 'markdown') return []
      const result = segmentPluginText(part.text, { part: index, anchors: resolvePluginTextAnchors(parts, [{ id: 'image', anchor: mount, anchorPoint }]) })
      if (!result.placed.length) return []
      assert.ok(result.segments[0].text.endsWith(mount))
      assert.equal(result.segments[1].kind, 'media')
      return [index]
    })
    assert.deepEqual(hits, [after === 2 ? 0 : 2])
  }
  assert.deepEqual(segmentPluginText(parts[0].text, { anchors: [{ id: 'old', anchor: '嗯。' }] }).placed, ['old'])
})

test('已保存插图在展示层重分块后回到匹配的正文段落', () => {
  const saved = numberParagraphs('雨停了。\n\n列车驶入站台。\n\n旅人上车。')[1]
  const anchors = [{ id: 'image', anchor: saved.text, anchorPoint: { para: saved.para, ...saved.point } }]
  const parts = projectDisplayParts('雨停了。\n\n<div>状态栏</div>\n\n**列车**驶入站台。\n\n旅人上车。').parts
  const resolved = resolvePluginTextAnchors(parts, anchors)
  assert.deepEqual(segmentPluginText(parts[0].text, { anchors: resolved }).placed, [])
  const result = segmentPluginText(parts[2].text, { part: 2, anchors: resolved })
  assert.deepEqual(result.segments.map(segment => segment.text?.trim() ?? segment.ids), ['**列车**驶入站台。', ['image'], '旅人上车。'])
})

test('角色别名、单侧站位和互不相同的动作分别写进 NovelAI 的角色栏', async () => {
  const definitions = { characters: [{ id: 'a', name: '阿青', match: 'Qing' }, { id: 'b', name: '小雨', match: 'Yu' }] }
  const plan = readDrawImage({ after: 1, title: '车站', scene: 'station', characters: [
    { who: 'Qing', action: 'headpat', target: 'Yu', position: 'right' },
    { who: '小雨', action: 'holding hands', target: '阿青' },
  ] }, [{ para: 1, text: '相遇。' }], definitions)
  const { characters } = await compileDrawImage(plan, definitions, { mode: 'tags', backend: 'novelai',
    outfitsFor: () => [], characterTags: () => ({ tags: [], negative: [] }) })
  assert.ok(parseFloat(characters[0].centers) > 0.6 && parseFloat(characters[1].centers) < 0.4)
  assert.match(characters[0].prompt, /source#headpat/)
  assert.match(characters[0].prompt, /target#holding hands/)
  assert.match(characters[1].prompt, /source#holding hands/)
  assert.match(characters[1].prompt, /target#headpat/)
})

test('工作台试写区分相同标签模式下的 SD 和 NovelAI，重复试写复用当前渠道结果', async t => {
  let plannerCalls = 0
  const call = { after: 1, title: '车站', scene: 'station', characters: [
    { who: '路人：blue hair', action: 'holding hands', target: '路人：red hair' },
    { who: '路人：red hair', action: 'smiling' },
  ] }
  const runtime = await (await imagePluginFixture(t, { config: { plannerStrategy: 'director', promptSystem: 'workbench', promptDefault: null, imageBackend: 'sdwebui', activeImageChannel: 'sd', promptMode: 'tags',
    imageChannels: [{ id: 'sd', provider: 'sdwebui', name: 'SD', baseUrl: 'http://127.0.0.1:7860' }, { id: 'nai', provider: 'novelai', name: 'NAI', baseUrl: 'https://example.test' }] },
    llm: { async *stream() { plannerCalls++; yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify(call) } } } },
  })).start()
  const trial = async id => {
    const res = await runtime.request('prompt-plan', { text: 'They meet on the platform.', generationMode: 'text', target: { kind: 'channel', id } })
    assert.equal(res.status, 200, JSON.stringify(res.body))
    return res.body
  }
  const sd = await trial('sd')
  assert.match(sd.plans[0].characters[0].prompt, /blue hair.*left.*holding hands.*toward the person on the right/)
  const nai = await trial('nai')
  assert.equal(nai.cached, false)
  assert.match(nai.plans[0].characters[0].prompt, /source#holding hands/)
  assert.equal((await trial('nai')).cached, true)
  assert.equal(plannerCalls, 2)
  await runtime.request('config', { plannerStrategy: 'state' })
  const previous = await trial('sd')
  assert.equal(previous.cached, false)
  assert.match(previous.plans[0].characters[0].prompt, /toward subject 2/)
})

test('递伞保留动作对象，伞柄的英文不触发牵手标记', async () => {
  const plan = readDrawImage({ after: 1, title: '递伞', scene: 'station', characters: [
    { who: '路人：navy hood', action: 'holding a white umbrella by its handle and passing it', target: '路人：yellow raincoat', back_view: true, position: 'left' },
    { who: '路人：yellow raincoat', action: 'receiving the umbrella', position: 'right' },
  ] }, [{ para: 1, text: '对方接过白伞。' }], {})
  const { characters } = await compileDrawImage(plan, {}, { mode: 'tags', backend: 'novelai', acceptsChinese: false })
  assert.match(characters[0].prompt, /from behind.*white umbrella.*toward subject 2 \(right\)/)
  assert.match(characters[1].prompt, /yellow raincoat.*receiving the umbrella/)
  assert.doesNotMatch(characters[0].prompt, /source#holding hands/)
})

test('第一张分镜在规划流结束前发往渠道，每张只发一次', async t => {
  const text = '月台上亮起了一盏蓝灯。\n\n一列红色火车驶入隧道。'
  const paragraphs = numberParagraphs(text)
  const requests = [], payloads = []
  const paused = Promise.withResolvers()
  let streamFinished = false
  const drawing = (after, scene) => ({ type: 'block-end', block: { type: 'tool-call', name: 'draw_image',
    arguments: JSON.stringify({ after, title: '第' + after + '幅', scene, shot: 'wide' }) } })
  const fixture = await imagePluginFixture(t, {
    config: { plannerStrategy: 'state', plannerCount: 2, imageBackend: 'sdwebui', activeImageChannel: 'sd', generationMode: 'text', promptMode: 'tags',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', name: 'SD', baseUrl: 'https://sd.example.test' }] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled() {}, promptSection() {},
      getTurn: async () => ({ text, paragraphs, textVersion: 'v1', card: { id: 'demo' } }),
      attach: async ({ item }) => ({ id: 'media-' + item.anchorPoint.para }), update: async () => {} },
    llm: { async *stream(request) {
      requests.push(request)
      assert.ok(request.tools?.some(tool => tool.name === 'draw_image'), '多出一次非规划模型调用')
      yield drawing(1, 'deserted platform, blue lantern')
      await paused.promise
      yield drawing(2, 'red train entering a tunnel')
      streamFinished = true
    } },
  })
  const runtime = await fixture.start()
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'https://sd.example.test/sdapi/v1/txt2img')
    payloads.push(JSON.parse(init.body))
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  assert.equal((await runtime.request('config', { plannerStrategy: 'candidates' })).status, 200)
  assert.equal((await fixture.read('config.json')).plannerStrategy, 'candidates')
  const pending = runtime.request('draw-turn', { gameId: 'g', turn: 1, instruction: '各画一张' })
  let result
  try {
    await t.waitFor(() => assert.equal(payloads.length, 1, '规划仍暂停时应已提交第一张'), { timeout: 5000 })
    assert.equal(streamFinished, false)
    assert.equal(requests.length, 1)
    assert.match(requests[0].system, /比较两个可画的瞬间/)
    assert.match(payloads[0].prompt, /deserted platform, blue lantern/)
    assert.doesNotMatch(payloads[0].prompt, /red train/)
  } finally {
    paused.resolve()
    result = await pending
  }
  assert.equal(result.status, 200)
  assert.equal(result.body.attached, 2, JSON.stringify(result.body))
  assert.equal(streamFinished, true)
  assert.equal(requests.length, 1, '两幅英文分镜共用一次规划，无额外翻译或重试')
  assert.equal(payloads.length, 2)
  assert.match(payloads[1].prompt, /red train entering a tunnel/)
})

test('原版方案也能选择 Agent 试写，按需批量查库并保留显式画风', async t => {
  const scene = '旅人在月台等车。'
  const payloads = []
  const requests = []
  const toolCall = (name, input) => ({ type: 'block-end', block: { id: name, type: 'tool-call', name, arguments: JSON.stringify(input) } })
  const runtime = await (await imagePluginFixture(t, {
    config: { plannerStrategy: 'original', storyImageAgentEnabled: true, imageBackend: 'sdwebui', activeImageChannel: 'sd', promptMode: 'tags',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', baseUrl: 'https://sd.example.test' }],
      stylePresets: [{ id: 'ink', name: '水墨', artist: 'ink wash', negative: 'neon colors' },
        { id: 'paper', name: '纸艺', artist: 'paper cut', negative: 'metallic finish' }], activePreset: 'ink' },
    definitions: { characters: [{ id: 'traveler', name: '旅人', traits: { face: 'green eyes' },
      outfits: [{ id: 'coat', name: '旅行外套', upper: 'blue coat' }] }] },
    llm: { async *stream(request) {
      requests.push(request)
      const reply = request.messages.find(message => message.toolCallId === 'find_image_assets')
      if (!reply) {
        assert.ok(request.tools.some(tool => tool.name === 'find_image_assets'))
        assert.match(request.system, /只画这一刻在场且可见的主体/)
        yield toolCall('find_image_assets', { queries: [{ kind: 'character', query: '旅人', after: 1 }, { kind: 'style', query: '纸艺' }] })
        return
      }
      const { results } = JSON.parse(reply.content[0].text)
      assert.match(JSON.stringify(results[0]), /green eyes.*旅行外套/s)
      if (!results[1].note) assert.equal(results[1].matches[0].id, 'paper')
      yield toolCall('draw_image', { after: 1, title: '等车', scene: 'quiet platform',
        characters: [{ who: '旅人', outfit: 'coat', action: 'waiting' }], ...(!results[1].note && { styleId: 'paper' }) })
    } },
  })).start()
  globalThis.fetch = async (_url, init) => {
    payloads.push(JSON.parse(init.body))
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  const trial = await runtime.request('prompt-plan', { text: scene, agent: true })
  assert.equal(trial.status, 200, JSON.stringify(trial.body))
  assert.equal(trial.body.agentRequests, 2)
  assert.equal(trial.body.plans[0].styleId, 'paper')
  assert.match(trial.body.plans[0].characters[0].prompt, /blue coat/)
  const locked = await runtime.request('prompt-plan', { text: scene, agent: true, tryoutStyle: 'ink' })
  assert.equal(locked.status, 200, JSON.stringify(locked.body))
  assert.equal(locked.body.plans[0].styleId, undefined)
  assert.equal(requests.length, 4)
  const { prompts, characters, drawImage } = trial.body.plans[0]
  const input = { text: prompts, characters, drawImage, tryoutStyle: 'paper' }
  const preview = await runtime.request('prompt-preview', { ...input, compare: 'style' })
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  assert.match(preview.body.result.positive, /paper cut/)
  assert.match(preview.body.result.negative, /metallic finish/)
  assert.doesNotMatch(preview.body.result.positive, /ink wash/)
  assert.doesNotMatch(preview.body.comparison.positive, /paper cut/)
  const submitted = await runtime.request('prompt-tryout', { ...input, token: preview.body.result.token, requestId: 'a'.repeat(32) })
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body))
  assert.equal((await runtime.terminal(submitted.body.job.id)).state, 'done')
  assert.equal(payloads.length, 1)
  assert.match(payloads[0].prompt, /paper cut/)
})

test('自动配图登记在正文定稿阶段，变量结算未完成时也提交图片', async t => {
  const text = '月台上亮起了一盏蓝灯。'
  const turn = { gameId: 'g', turn: 1, text, paragraphs: numberParagraphs(text), textVersion: 'final', card: { id: 'demo' } }
  const submitted = []
  let registered, settled = false
  const fixture = await imagePluginFixture(t, {
    config: { plannerStrategy: 'director', plannerEnabled: true, storyImageAgentEnabled: true, storyImageInBackground: true, plannerCount: 1,
      imageBackend: 'sdwebui', activeImageChannel: 'sd', promptMode: 'tags',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', baseUrl: 'https://sd.example.test' }] },
    tavern: { apiVersion: 8, capabilities: { settlementTasksOnReply: 1 }, list: async () => [], onTurnSettled() {}, promptSection() {},
      settlementTask(task) { registered = task; return () => {} },
      backgroundModel: async () => ({ provider: 'mock', model: 'background' }),
      getTurn: async () => turn, attach: async () => ({ id: 'media' }), update: async () => {} },
    llm: { async *stream() { assert.fail('正文定稿任务使用酒馆后台 Agent') } },
  })
  await fixture.start()
  await t.waitFor(() => assert.ok(registered, fixture.logs.join('\n')))
  assert.equal(registered.phase, 'parallel')
  assert.equal(registered.runOnReply, true)
  globalThis.fetch = async (_url, init) => {
    submitted.push({ settled, prompt: JSON.parse(init.body).prompt })
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  await registered.run({ ...turn, signal: new AbortController().signal, async runAgent(options) {
    assert.equal(settled, false)
    assert.equal(options.inheritWebSearch, true)
    const find = options.tools.find(tool => tool.name === 'find_image_assets')
    const first = await find.execute({ queries: [{ kind: 'style', query: '动画' }] })
    assert.ok(first.results[0].matches.some(style => style.id === 'builtin:galgame-anime'))
    const followup = await find.execute({ queries: [{ kind: 'visual', query: '逆光' }] })
    assert.equal(followup.ok, true)
    const draw = options.tools.find(tool => tool.name === 'draw_image')
    assert.equal(draw.execute({ after: 1, title: '蓝灯', scene: 'empty platform, blue lantern' }).ok, true)
    return { text: '', traceSessionId: 'image-agent-child' }
  } })
  await t.waitFor(() => assert.equal(submitted.length, 1))
  settled = true
  assert.deepEqual(submitted.map(request => request.settled), [false])
  assert.match(submitted[0].prompt, /blue lantern/)
})

test('正文 Agent 只查询本局已有插图，并把选中的历史图按指定用途传给渠道', async t => {
  const text = '她换上新衣走出书店。'
  const turn = { gameId: 'game', turn: 2, text, paragraphs: numberParagraphs(text), textVersion: 'v2', card: { id: 'demo' } }
  let registered
  const fixture = await imagePluginFixture(t, {
    config: { plannerStrategy: 'director', plannerEnabled: true, storyImageAgentEnabled: true, storyImageInBackground: true, plannerCount: 1,
      imageBackend: 'openai', activeImageChannel: 'online', promptMode: 'natural', generationMode: 'auto',
      imageChannels: [{ id: 'online', provider: 'openai', baseUrl: 'https://art.example/v1', model: 'gpt-image-1', authMode: 'none' }] },
    tavern: { apiVersion: 8, capabilities: { settlementTasksOnReply: 1 }, list: async () => [], onTurnSettled() {}, promptSection() {},
      settlementTask(task) { registered = task; return () => {} },
      backgroundModel: async () => ({ provider: 'mock', model: 'background' }),
      getTurn: async () => turn, attach: async () => ({ id: 'media' }), update: async () => {} },
    llm: { async *stream() { assert.fail('本次配图应交给后台 Agent') } },
  })
  const sent = []
  globalThis.fetch = async (url, init) => {
    sent.push(init.body)
    return imageJson({ data: [{ b64_json: IMAGE_PNG.toString('base64') }] })
  }
  const runtime = await fixture.start()
  const create = async sessionId => {
    const response = await runtime.request('jobs', { tag: 'A quiet railway station.', sessionId, turn: 1, generationMode: 'text' })
    return (await runtime.terminal(response.body.id)).id
  }
  const previous = await create('game')
  await create('other')
  let found, drawn
  await registered.run({ ...turn, signal: new AbortController().signal, async runAgent(options) {
    const find = options.tools.find(tool => tool.name === 'find_image_assets')
    const draw = options.tools.find(tool => tool.name === 'draw_image')
    const result = await find.execute({ queries: [{ kind: 'history', query: '第1轮' }] })
    found = result.results[0]
    drawn = draw.execute({ after: 1, title: '书店', scene: 'A woman leaves the bookstore in her new coat.',
      historyReference: { id: previous, purpose: '画风' } })
    return { text: '' }
  } })
  assert.deepEqual(found?.matches.map(job => job.id), [previous], fixture.logs.slice(-3).join('\n'))
  assert.equal(found.canReference, true)
  assert.equal(drawn.ok, true, JSON.stringify(drawn))
  await t.waitFor(() => assert.equal(sent.length, 3, fixture.logs.slice(-3).join('\n')))
  assert.equal(sent[2].getAll('image[]').length, 1)
  assert.match(sent[2].get('prompt'), /仅沿用 <image1> 的画风/)
  const history = await runtime.request('history?source=play')
  const jobId = history.body.jobs.find(job => job.turn === 2).id
  assert.equal((await runtime.terminal(jobId)).state, 'done')
  const redraw = await runtime.request('redraw', { jobId, refreshReferences: true })
  assert.equal(redraw.status, 200, redraw.body.error)
  assert.equal((await runtime.terminal(redraw.body.jobId)).state, 'done')
  assert.equal(sent[3].getAll('image[]').length, 1)
  assert.match(sent[3].get('prompt'), /仅沿用 <image1> 的画风/)
})

test('关闭自动配图后，手动配图仍进入酒馆后台并记录子智能体', async t => {
  const text = '月台上亮起了一盏蓝灯。'
  const paragraphs = numberParagraphs(text)
  const runs = []
  const drawing = { after: 1, title: '蓝灯', scene: 'empty platform, blue lantern', composition: 'low angle', styleId: 'unregistered-style' }
  const runtime = await (await imagePluginFixture(t, {
    config: { plannerEnabled: false, storyImageAgentEnabled: true, storyImageInBackground: true, plannerCount: 1, plannerStrategy: 'director',
      imageBackend: 'sdwebui', activeImageChannel: 'sd', promptMode: 'tags',
      imageChannels: [{ id: 'sd', provider: 'sdwebui', baseUrl: 'https://sd.example.test' }] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled() {}, promptSection() {},
      settlementTask() { assert.fail('自动配图关闭时不登记结算任务') },
      capabilities: { taskHistoryRecall: 1 },
      getTurnState: async () => ({ turn: 1, textVersion: runs.length ? 'rewritten' : 'v1' }),
      backgroundModel: async () => ({ provider: 'mock', model: 'background' }),
      getTurn: async () => ({ text, paragraphs, textVersion: 'v1', card: { id: 'demo' } }),
      attach: async () => ({ id: 'media' }), update: async () => {},
      async runTask(options) {
        runs.push(options)
        assert.equal(options.taskName, 'story-image-manual')
        assert.equal(options.selection.model, runs.length === 1 ? 'background' : 'planner')
        assert.equal(options.inheritWebSearch, true)
        assert.deepEqual(options.historyRecall, runs.length === 1 ? { turn: 1, textVersion: 'v1' } : undefined)
        assert.ok(options.tools.some(tool => tool.name === 'find_image_assets'))
        assert.ok(options.tools.find(tool => tool.name === 'draw_image').parameters.properties.composition)
        assert.match(options.tools.find(tool => tool.name === 'draw_image').execute({ ...drawing, after: 2 }).error, /段号/)
        assert.equal(options.tools.find(tool => tool.name === 'draw_image').execute(drawing).ok, true)
        return { text: '', traceSessionId: 'image-agent-child' }
      } },
    llm: { async *stream() { yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify(drawing) } } } },
  })).start()
  const sent = []
  globalThis.fetch = async (_, init) => {
    sent.push(JSON.parse(init.body).prompt)
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  const result = await runtime.request('draw-turn', { gameId: 'g', turn: 1 })
  assert.equal(result.body.attached, 1, JSON.stringify(result.body))
  assert.match(sent[0], /empty platform, blue lantern, low angle/)
  assert.equal(runs.length, 1)
  const [{ id }] = (await runtime.request('runtime')).body.tasks
  const { log } = (await runtime.request('task-log?id=' + id)).body
  assert.equal(log.plannerSource, 'tavern-manual-background')
  assert.deepEqual(log.agentSessions, ['image-agent-child'])
  assert.equal((await runtime.request('config', { storyImageInBackground: false })).status, 200)
  const foreground = await runtime.request('draw-turn', { gameId: 'g', turn: 1 })
  assert.equal(foreground.body.attached, 1, JSON.stringify(foreground.body))
  assert.equal(sent[1], sent[0])
  assert.equal(runs.length, 2)
})
