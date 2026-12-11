import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildStructuredReferenceText, referenceScopedDefinitions, resolveImageReferences } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/reference-images.js'
import { compileChannelJob, expandRosterCalls } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/index.js'
import { imagePluginFixture, imageJson, IMAGE_PNG } from './fixtures/image-plugin-runtime.mjs'

test('默认规则升级接口预览并按指纹更新，陈旧预览不覆盖编辑', async t => {
  const fixture = await imagePluginFixture(t)
  const runtime = await fixture.start()
  const before = await runtime.request('worldbook-upgrade?book=main')
  assert.equal(before.status, 200)
  const entry = before.body.upgrade.entries[0]
  await runtime.request('worldbook-entry', { format: 'structured', book: 'main', index: 0, patch: { content: '用户自定义规则' } })
  const stale = await runtime.request('worldbook-upgrade', { book: 'main', expectedFingerprint: before.body.upgrade.fingerprint, entryIds: [entry.id] })
  assert.equal(stale.status, 409)
  const preview = await runtime.request('worldbook-upgrade?book=main')
  assert.equal(preview.body.upgrade.entries[0].state, 'customized')
  const updated = await runtime.request('worldbook-upgrade', { book: 'main', expectedFingerprint: preview.body.upgrade.fingerprint, entryIds: [entry.id] })
  assert.equal(updated.status, 200)
  assert.equal(updated.body.upgrade.entries[0].state, 'current')
  assert.ok(updated.body.upgrade.backupFile)
  assert.equal((await runtime.request('worldbook-upgrade?book=invalid')).status, 400)
})

test('世界书编辑格式自动保存并在重启后保留，生图格式不变', async t => {
  const fixture = await imagePluginFixture(t, { config: { promptMode: 'natural' } })
  const runtime = await fixture.start()
  const saved = await runtime.request('config', { config: { worldbookEditorFormat: 'structured' } })
  assert.equal(saved.status, 200)
  assert.equal(saved.body.state.config.worldbookEditorFormat, 'structured')
  assert.equal(saved.body.state.config.promptMode, 'natural')
  await runtime.close()
  const restarted = await fixture.start()
  const state = await restarted.request('state')
  assert.equal(state.body.config.worldbookEditorFormat, 'structured')
  assert.equal(state.body.config.promptMode, 'natural')
  assert.equal(state.body.worldbookFormat, 'natural')
})

test('规则组拖拽保存真实条目顺序，旧快照无法覆盖现有规则', async t => {
  const runtime = await (await imagePluginFixture(t)).start()
  const read = async () => (await runtime.request('worldbook?format=structured')).body.worldbookBooks.find(book => book.key === 'main').entries
  const entries = await read()
  const move = { format: 'structured', book: 'main', index: 0, moveTo: 2,
    orderSnapshot: entries.map(entry => [entry.comment, entry.content]) }
  assert.equal((await runtime.request('worldbook-entry', move)).status, 200)
  assert.deepEqual((await read()).slice(0, 3).map(entry => entry.comment), [entries[1], entries[2], entries[0]].map(entry => entry.comment))
  assert.equal((await runtime.request('worldbook-entry', move)).status, 400)
  const current = await read()
  const staleEdit = { format: 'structured', book: 'main', index: 0, expectedEntry: entries[0] }
  assert.equal((await runtime.request('worldbook-entry', { ...staleEdit, patch: { content: '旧窗口草稿' } })).status, 400)
  assert.equal((await runtime.request('worldbook-entry', { ...staleEdit, remove: true })).status, 400)
  assert.deepEqual(await read(), current)
  assert.equal((await runtime.request('worldbook-entry', { ...staleEdit, expectedEntry: current[0], patch: { content: '当前条目' } })).status, 200)
})

test('play gallery returns older images as summaries and loads the full prompt on demand', async t => {
  const fixture = await imagePluginFixture(t)
  const file = join(fixture.pluginRoot, 'gallery-fixture.png')
  await writeFile(file, IMAGE_PNG)
  const jobs = Object.fromEntries(Array.from({ length: 65 }, (_, index) => {
    const id = 'play-' + index
    return [id, { id, file, state: 'done', createdAt: 1000 + index, byteLength: IMAGE_PNG.byteLength, mediaType: 'image/png',
      favorite: index === 0, trashedAt: index === 1 ? 1100 : null, positive: 'full-prompt-' + index }]
  }))
  await writeFile(join(fixture.pluginRoot, 'jobs-store.json'), JSON.stringify(jobs))
  const runtime = await fixture.start()
  const gallery = (await runtime.request('history?source=play&view=gallery')).body.jobs
  assert.equal(gallery.length, 64)
  assert.ok(gallery.some(job => job.id === 'play-0' && job.hasImage && !Object.hasOwn(job, 'positive')))
  assert.equal((await runtime.request('history?source=play')).body.jobs.length, 60)
  assert.deepEqual((await runtime.request('history?source=play&view=gallery&gallery=favorite')).body.jobs.map(job => job.id), ['play-0'])
  assert.equal((await runtime.request('jobs?id=play-0')).body.job.positive, 'full-prompt-0')
})

test('global resolution and negative opt-out reach a custom single-prompt channel from the workbench', async t => {
  const fixture = await imagePluginFixture(t, {
    config: {
      imageBackend: 'custom', activeImageChannel: 'relay', generationMode: 'text', promptMode: 'structured',
      imageChannels: [{ id: 'relay', provider: 'custom', baseUrl: 'https://relay.example.test/v1', model: 'gpt-image-1',
        options: { apiProtocol: 'openai', size: '1024x1536' } }],
    },
    definitions: { characters: [{ id: 'mira', name: 'Mira', traits: { face: 'black hair', negative: 'green lipstick' } }] },
  })
  const runtime = await fixture.start()
  const requests = []
  globalThis.fetch = async (_url, init) => {
    requests.push(JSON.parse(init.body))
    return imageJson({ data: [{ b64_json: IMAGE_PNG.toString('base64') }] })
  }
  const input = {
    text: 'Mira reads in the library. <negative>purple scarf</negative>',
    negative: 'oversaturated colors', size: '832x1216',
  }
  const before = await runtime.request('prompt-preview', input)
  assert.equal(before.status, 200, JSON.stringify(before.body))
  assert.match(before.body.result.negative, /green lipstick/)
  const saved = await runtime.request('config', { imageStoryResolution: '1216×832', negativePromptEnabled: false })
  assert.equal(saved.body.state.config.imageStoryResolution, '1216x832')
  assert.equal(saved.body.state.config.negativePromptEnabled, false)
  const preview = await runtime.request('prompt-preview', input)
  assert.equal(preview.status, 200, JSON.stringify(preview.body))
  assert.equal(preview.body.result.negative, '')
  assert.match(preview.body.result.combined, /black hair/)
  assert.doesNotMatch(preview.body.result.combined, /green lipstick|purple scarf|oversaturated colors/)
  const sent = await runtime.request('prompt-tryout', { ...input, token: preview.body.result.token, requestId: 'b'.repeat(32) })
  assert.equal(sent.status, 200, JSON.stringify(sent.body))
  assert.equal((await runtime.terminal(sent.body.job.id)).state, 'done')
  assert.equal(requests[0].size, '1536x1024')
  assert.equal(requests[0].prompt, preview.body.result.combined)
})

const image = { id: 'a'.repeat(64), mediaType: 'image/png', byteLength: IMAGE_PNG.length, name: '身份.png' }
const defs = { characters: [{ id: 'jiang', name: '江铭', traits: { face: '旧外貌不应注入' }, referenceImage: image, outfits: [] }], outfits: [] }

test('旧快照占位标记经结构化编译清除，但保留姓名、无图人物资料和自定义分节', () => {
  const library = structuredClone(defs)
  library.characters.push({ id: 'chen', name: '陈安', traits: { face: '黑发，白衬衫' }, outfits: [] })
  const selected = resolveImageReferences({ subjects: [{ characterId: 'jiang' }, { characterId: 'chen' }], definitions: library })
  const legacy = referenceScopedDefinitions(library, selected.references, { subjects: selected.subjects })
  assert.match(legacy.characters[0].traits.face, /characterId/)
  const scoped = referenceScopedDefinitions(legacy, selected.references, { subjects: selected.subjects, markers: false })
  const source = '【自定义场面】\n${"name":"江铭"}$和陈安各拿一把伞。\n\n【用户约束】\n保留[文字]和 (记号:1.2)。'
  const expanded = expandRosterCalls(source, scoped, 'sfw', { style: 'structured' })
  assert.match(expanded, /江铭和陈安/)
  const output = compileChannelJob({ params: { tag: expanded, rawTag: source, referenceText: buildStructuredReferenceText(selected.references) }, definitions: scoped,
    config: { promptMode: 'structured', imageBackend: 'atlascloud' }, channel: { provider: 'atlascloud' } })
  assert.doesNotMatch(output.positive, /characterId|身份参照图|旧外貌|人物“江铭”：/)
  assert.match(output.positive, /黑发，白衬衫/)
  assert.ok(output.positive.includes('保留[文字]和 (记号:1.2)。'))
  assert.equal((output.positive.match(/参考图1 →/g) || []).length, 1)
  assert.match(legacy.characters[0].traits.face, /characterId/, 'old snapshot is immutable')
})

test('行内引用不重复朝向，独立宏保留朝向，歧义别名不改写', () => {
  const characters = [
    { id: 'yue', name: '洛玥', match: '洛凰，月姐' },
    { id: 'mi', name: '洛米', match: '洛璃，月姐' }
  ]
  const raw = '洛璃扶着${"name":"yue","angle":"低头"}$。月姐站在门口。\n${"name":"mi","angle":"侧身朝窗"}$'
  const expanded = expandRosterCalls(raw, { characters }, 'sfw', { style: 'structured' })
  assert.equal(expanded, '洛米扶着洛玥。月姐站在门口。\n人物“洛米”：侧身朝窗')
})

test('真实任务组装一次绑定；改词重画、重启仍使用快照，不累积说明', async t => {
  const calls = []
  const fixture = await imagePluginFixture(t, { config: { generationMode: 'reference', promptMode: 'structured' } })
  globalThis.fetch = async (url, init = {}) => {
    if (url.endsWith('/uploadMedia')) return imageJson({ data: { download_url: 'https://images.example.test/ref.png' } })
    if (url.endsWith('/generateImage')) { calls.push(JSON.parse(init.body)); return imageJson({ data: { id: 'img-' + calls.length, status: 'completed', outputs: ['https://images.example.test/out.png'] } }) }
    return new Response(IMAGE_PNG)
  }
  const runtime = await fixture.start()
  const upload = await runtime.request('reference-image', { data: IMAGE_PNG.toString('base64'), mediaType: 'image/png' })
  const library = structuredClone(defs)
  library.characters[0].referenceImage = upload.body.referenceImage
  await runtime.request('definitions', { definitions: library })
  const raw = '人物\n江铭，一名年轻男子。\n\n动作\n一手撑住床沿，侧转回望。'
  const start = await runtime.request('jobs', { tag: raw, subjects: [{ characterId: 'jiang' }] })
  assert.equal(start.status, 200)
  const original = await runtime.terminal(start.body.id)
  assert.equal(original.state, 'done')
  const detail = (await runtime.request('job-detail?id=' + original.id)).body.job
  assert.equal(detail.rawPrompt, raw)
  assert.equal(detail.promptAssembly.version, 2)
  assert.deepEqual(detail.promptAssembly.definitionAdditions, [])
  assert.equal(detail.rawPromptSource, 'rawTag')
  const restarted = await fixture.start()
  const redraw = await restarted.request('redraw', { jobId: original.id, prompt: raw + '\n神情警觉。' })
  assert.equal(redraw.status, 200)
  assert.equal((await restarted.terminal(redraw.body.jobId)).state, 'done')
  assert.equal(calls.length, 2)
  for (const payload of calls) {
    assert.ok(payload.prompt.startsWith('【参考图对应与一致性】\n'))
    assert.equal((payload.prompt.match(/参考图1 →/g) || []).length, 1)
    assert.doesNotMatch(payload.prompt, /characterId|outfitId|人物“江铭”：|服装图|换装|湿衣|破损/)
    assert.ok(payload.prompt.includes(raw), 'manual/redraw text is not destructively rewritten by keyword removal')
  }
})

test('参考生图的跨分节人物称呼、动作宏和参考绑定在提交前统一', async t => {
  const calls = []
  const fixture = await imagePluginFixture(t, { config: { generationMode: 'reference', promptMode: 'structured' } })
  globalThis.fetch = async (url, init = {}) => {
    if (url.endsWith('/uploadMedia')) return imageJson({ data: { download_url: 'https://images.example.test/ref.png' } })
    if (url.endsWith('/generateImage')) { calls.push(JSON.parse(init.body)); return imageJson({ data: { id: 'issue-731', status: 'completed', outputs: ['https://images.example.test/out.png'] } }) }
    return new Response(IMAGE_PNG)
  }
  const runtime = await fixture.start()
  const upload = await runtime.request('reference-image', { data: IMAGE_PNG.toString('base64'), mediaType: 'image/png' })
  const library = { characters: [
    { id: 'yue', name: '洛玥', match: '洛凰', referenceImage: upload.body.referenceImage, consistencyText: '18岁少女。', traits: {}, outfits: [] },
    { id: 'mi', name: '洛米', match: '洛璃', referenceImage: upload.body.referenceImage, consistencyText: '9岁小女孩。', traits: {}, outfits: [] }
  ] }
  await runtime.request('definitions', { definitions: library })
  const unknownId = 'c1794034469564y2pj'
  const raw = [
    '【人物与表情】\n${"name":"mi","angle":"仰脸"}$仰起小脸。',
    '【服装】\n${"name":"洛凰","angle":"垂眸"}$穿玄黑色上袄。洛璃穿浅色外套。',
    '【动作】\n洛璃紧贴洛凰身侧。${"name":"' + unknownId + '","angle":"侧脸朝桥头"}$被洛凰抱着。',
    '【约束】\n洛璃的手不越到洛凰手臂；' + unknownId + '侧身坐稳。'
  ].join('\n\n')
  const start = await runtime.request('jobs', { tag: raw, negative: '洛璃的手不要遮住洛凰。', subjects: [{ characterId: 'yue' }, { characterId: 'mi' }] })
  assert.equal(start.status, 200)
  const job = await runtime.terminal(start.body.id)
  assert.equal(job.state, 'done')
  const detail = (await runtime.request('job-detail?id=' + job.id)).body.job
  assert.equal(detail.rawPrompt, raw)
  assert.deepEqual(detail.promptAssembly.unresolvedCharacterIds, [unknownId])
  assert.equal(calls.length, 1)
  const prompt = calls[0].prompt
  assert.ok(prompt.startsWith('【参考图对应与一致性】\n人物的面部特征、发型和体型比例依据对应身份参考图及随附说明。\n\n参考图1 → 洛玥（身份参考）：18岁少女。\n参考图2 → 洛米（身份参考）：9岁小女孩。'))
  assert.doesNotMatch(prompt, /洛凰|洛璃|c1794034469564y2pj|仰脸|垂眸|以本张描述为准|一致性补充/)
  assert.match(prompt, /洛米仰起小脸/)
  assert.match(prompt, /洛玥穿玄黑色上袄。洛米穿浅色外套/)
  assert.match(prompt, /洛米紧贴洛玥身侧。未匹配人物1；侧脸朝桥头；被洛玥抱着/)
  assert.match(prompt, /洛米的手不越到洛玥手臂；未匹配人物1侧身坐稳/)
  assert.match(prompt, /洛米的手不要遮住洛玥/)
})

test('sync: saving and restarting preserves structured mode alongside the Chinese switch', async t => {
  const fixture = await imagePluginFixture(t)
  const runtime = await fixture.start()
  assert.equal((await runtime.request('config', { promptMode: 'structured', allowChinesePrompt: true })).status, 200)
  const saved = await fixture.read('config.json')
  assert.equal(saved.promptMode, 'structured')
  assert.equal(saved.allowChinesePrompt, true)
  const restarted = await fixture.start()
  const state = await restarted.request('state')
  assert.equal(state.body.config.promptMode, 'structured')
  assert.equal(state.body.config.allowChinesePrompt, true)
  assert.equal((await restarted.request('config', { allowChinesePrompt: false })).status, 200)
  assert.equal((await fixture.read('config.json')).allowChinesePrompt, false)
  assert.equal((await restarted.request('config', { allowChinesePrompt: 'true' })).status, 200)
  assert.equal((await fixture.read('config.json')).allowChinesePrompt, false, 'string true must not enable the switch')
})

test('sync: compiled character positive and negative prompts honor Chinese opt-in without flattening structured text', () => {
  const source = '【人物】\n黑发，白衬衫。\n\n【约束】\n保留[文字]。'
  for (const allowChinesePrompt of [false, true]) {
    const structured = compileChannelJob({ params: { tag: source, characters: [{ prompt: source, uc: '不要帽子。\n不要眼镜。' }] },
      definitions: {}, config: { promptMode: 'structured', imageBackend: 'comfyui', allowChinesePrompt }, channel: { provider: 'comfyui' } })
    assert.ok(structured.positive.includes(source))
    assert.match(structured.negative, /不要帽子。\n不要眼镜。/)
    const tags = compileChannelJob({ params: { tag: 'portrait', characters: [{ prompt: '黑发, portrait', uc: '帽子, hat' }] },
      definitions: {}, config: { promptMode: 'tags', imageBackend: 'comfyui', allowChinesePrompt }, channel: { provider: 'comfyui' } })
    assert.equal(tags.positive.includes('黑发'), allowChinesePrompt)
    assert.equal(tags.negative.includes('帽子'), allowChinesePrompt)
  }
})
