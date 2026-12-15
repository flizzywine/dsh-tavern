import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { imagePluginFixture, imageJson, IMAGE_PNG } from './fixtures/image-plugin-runtime.mjs'
import { drawStrategies } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/draw-strategy.js'
import { listPromptPresets } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'

const template = (id, text, purpose = 'both') => ({ id, name: id, enabled: true, independent: true,
  structure: { format: 'natural', purpose, targets: [{ kind: 'workflow', id: 'same-workflow' }], blocks: [{ kind: 'positive', title: '画风', text }] } })

test('worldbook mode actually injects saved legacy rules; switching to workbench uses template rules and preserves the book', async t => {
  const systems = []
  const fixture = await imagePluginFixture(t, { config: { promptSystem: 'worldbook', promptMode: 'structured', generationMode: 'text', promptDefault: null },
    llm: { async *stream(request) {
      systems.push(request.system)
      assert.ok(request.sessionId)
      if (request.tools?.length) yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({ after: 1, title: '门前的旅人', scene: 'a traveler at the door' }) } }
      else yield { type: 'text-delta', text: '<images><image><regex>旅人站在门前。</regex><prompts>【画面】\n成年旅人站在门前。</prompts><negative_prompt>extra people, watermark</negative_prompt></image></images>' }
    } } })
  const runtime = await fixture.start()
  const imported = await runtime.request('worldbook-import', { format: 'structured', book: 'main', worldbook: { name: '旧规则', entries: [
    { comment: '旧画风', content: 'LEGACY_RULE_REAL_PATH', enabled: true, activation: 'always' },
    { comment: '门前场景', content: 'MATCHED_SCENE_RULE', enabled: true, activation: 'keywords', keywords: ['门前'] },
    { comment: '站台场景', content: 'UNMATCHED_SCENE_RULE', enabled: true, activation: 'keywords', keywords: ['车站'] },
    { comment: '停用规则', content: 'DISABLED_SCENE_RULE', enabled: false, activation: 'always' },
  ] } })
  assert.equal(imported.status, 200)
  const input = { text: '旅人站在门前。', generationMode: 'text', forceFresh: true }
  const modernTemplate = { id: 'modern', name: '模板', independent: true, structure: { format: 'structured', blocks: [{ kind: 'output', title: '生成方式', format: 'structured', text: 'MODULAR_RULE_REAL_PATH' }] } }
  let modern
  for (const plannerStrategy of Object.keys(drawStrategies)) {
    await runtime.request('config', { config: { promptSystem: 'worldbook', plannerStrategy } })
    systems.length = 0
    const legacy = await runtime.request('prompt-plan', input)
    assert.equal(legacy.status, 200, JSON.stringify(legacy.body))
    assert.ok(systems.length > 0)
    for (const system of systems) {
      assert.match(system, /LEGACY_RULE_REAL_PATH/, plannerStrategy)
      assert.match(system, /MATCHED_SCENE_RULE/, plannerStrategy)
      assert.doesNotMatch(system, /UNMATCHED_SCENE_RULE|DISABLED_SCENE_RULE/, plannerStrategy)
    }
    await runtime.request('config', { config: { promptSystem: 'workbench', plannerStrategy } })
    systems.length = 0
    modern = await runtime.request('prompt-plan', { ...input, template: modernTemplate })
    assert.equal(modern.status, 200, JSON.stringify(modern.body))
    assert.ok(systems.length > 0)
    for (const system of systems) {
      assert.match(system, /MODULAR_RULE_REAL_PATH/, plannerStrategy)
      assert.doesNotMatch(system, /LEGACY_RULE_REAL_PATH|MATCHED_SCENE_RULE|DISABLED_SCENE_RULE/, plannerStrategy)
    }
    const linked = structuredClone(modernTemplate)
    linked.structure.blocks[0].worldbookBookId = ''
    linked.structure.blocks.push({ kind: 'rule', title: '镜头', text: 'EXTRA_SHOT_RULE' })
    const combined = await runtime.request('prompt-plan', { ...input, template: linked })
    assert.equal(combined.status, 200, combined.body.error)
    assert.equal(combined.body.worldbook.name, '旧规则')
    assert.match(systems.at(-1), /LEGACY_RULE_REAL_PATH/, plannerStrategy)
    assert.match(systems.at(-1), /MATCHED_SCENE_RULE/, plannerStrategy)
    assert.match(systems.at(-1), /EXTRA_SHOT_RULE/, plannerStrategy)
    assert.doesNotMatch(systems.at(-1), /MODULAR_RULE_REAL_PATH/, plannerStrategy)
  }
  assert.equal(modern.body.plans[0].negative, 'extra people, watermark')
  const preview = await runtime.request('prompt-preview', { text: modern.body.plans[0].prompts, negative: modern.body.plans[0].negative, generationMode: 'text' })
  assert.equal(preview.status, 200, JSON.stringify(preview.body)); assert.match(preview.body.result.negative, /extra people, watermark/)
  const exported = await runtime.request('worldbook-export?format=structured&book=main')
  assert.match(exported.bytes.toString(), /LEGACY_RULE_REAL_PATH/)
})

test('a workbench output references live image rules in drafts and saved templates while keeping its other modules', async t => {
  const systems = []
  const fixture = await imagePluginFixture(t, {
    config: { promptSystem: 'worldbook', plannerStrategy: 'original', generationMode: 'text', promptDefault: null },
    llm: { async *stream(request) {
      systems.push(request.system)
      if (request.tools?.length) yield { type: 'block-end', block: { type: 'tool-call', name: 'draw_image', arguments: JSON.stringify({ after: 1, title: '门前', scene: 'a traveler at the door' }) } }
      else yield { type: 'text-delta', text: '<image><regex>旅人站在门前。</regex><prompts>a traveler at the door</prompts></image>' }
    } },
  })
  const runtime = await fixture.start()
  const book = await runtime.request('worldbook-library', { purpose: 'image', name: '旅途', worldbook: { entries: [
    { comment: '光线', content: 'BOOK_LIGHT' },
    { comment: '门口', content: 'BOOK_DOOR', keywords: ['门前'], andKeywords: ['旅人'] },
    { comment: '室内', content: 'BOOK_ROOM', keywords: ['室内'] },
    { comment: '渠道', content: 'BOOK_CHANNEL', backends: ['other-channel'] },
    { comment: '停用', content: 'BOOK_DISABLED', enabled: false },
  ] } })
  assert.equal(book.status, 200)
  const output = { kind: 'output', title: '生成方式', format: 'natural', text: 'SAVED_RULE', worldbookBookId: book.body.id }
  const draft = template('travel', 'paper cut')
  draft.independent = false
  draft.structure.generationRules = 'OLD_RULE'
  draft.structure.blocks.push(output, { kind: 'rule', title: '现场补充', text: 'EXTRA_RULE' })
  const input = { text: '旅人站在门前。' }
  const trial = await runtime.request('prompt-plan', { ...input, template: draft })
  assert.equal(trial.status, 200, trial.body.error)
  assert.equal(trial.body.worldbook.name, '旅途')
  assert.deepEqual(trial.body.worldbook.included.map(e => [e.index, e.reason]), [[0, 'always'], [1, 'keyword-and-match']])
  assert.deepEqual(trial.body.worldbook.omitted.map(e => e.reason), ['keyword-miss', 'backend-mismatch', 'disabled'])
  assert.match(systems.at(-1), /BOOK_LIGHT/)
  assert.match(systems.at(-1), /BOOK_DOOR/)
  assert.match(systems.at(-1), /EXTRA_RULE/)
  assert.doesNotMatch(systems.at(-1), /SAVED_RULE|OLD_RULE|BOOK_ROOM|BOOK_CHANNEL|BOOK_DISABLED|Apply the selected visual profile/)
  const preview = await runtime.request('prompt-preview', { text: trial.body.plans[0].prompts, template: draft })
  assert.match(preview.body.result.positive, /paper cut/)
  const saved = await runtime.request('config', { config: { promptSystem: 'workbench', promptPresets: [draft], activePromptPreset: draft.id } })
  assert.equal(saved.status, 200, saved.body.error)
  assert.equal((await runtime.request('prompt-plan', input)).body.worldbook.id, book.body.id)
  assert.equal((await runtime.request('prompt-plan', input)).body.cached, true)
  assert.equal((await runtime.request('worldbook-entry', { bookId: book.body.id, index: 0, patch: { content: 'BOOK_DUSK' } })).status, 200)
  assert.equal((await runtime.request('prompt-plan', input)).body.cached, false)
  assert.match(systems.at(-1), /BOOK_DUSK/)
  assert.doesNotMatch(systems.at(-1), /BOOK_LIGHT/)
  output.worldbookBookId = 'natural:outfits'
  assert.equal((await runtime.request('config', { config: { promptPresets: [draft] } })).status, 400)
  assert.equal((await runtime.request('prompt-plan', { ...input, template: draft })).status, 400)
  delete output.worldbookBookId
  const own = await runtime.request('prompt-plan', { ...input, template: draft })
  assert.equal(own.status, 200)
  assert.equal(own.body.worldbook, undefined)
  assert.match(systems.at(-1), /SAVED_RULE/)
  assert.match(systems.at(-1), /OLD_RULE/)
  assert.doesNotMatch(systems.at(-1), /BOOK_DUSK/)
})

test('story worldbook and format overrides retain preset modules and routing without changing the draft or the next preset', async t => {
  const systems = []
  const channels = ['default', 'illustration'].map(id => ({ id, name: id, provider: 'openai', authMode: 'none', baseUrl: 'https://' + id + '.example.test/v1' }))
  const preset = template('travel', 'paper cut')
  preset.structure.targets = [{ kind: 'channel', id: 'illustration' }]
  preset.structure.blocks.push(
    { kind: 'style', title: '原画风', text: 'INK_WASH' },
    { kind: 'output', title: '生成方式', format: 'natural', text: 'PRESET_RULE' },
    { kind: 'rule', title: '光线', text: 'LIGHT_RULE' },
  )
  const other = { ...preset, id: 'other', name: 'other', plannerExtra: '' }
  preset.plannerExtra = 'TRAVEL_INK'
  const fixture = await imagePluginFixture(t, {
    config: { promptSystem: 'workbench', plannerStrategy: 'original', generationMode: 'text',
      imageBackend: 'openai', imageChannels: channels, activeImageChannel: 'default',
      activePromptPreset: preset.id, promptPresets: [preset, other], plannerExtra: 'DAILY_EXTRA' },
    llm: { async *stream(request) {
      systems.push(request.system)
      yield { type: 'text-delta', text: '<image><regex>旅人站在门前。</regex><prompts>a traveler at the door</prompts></image>' }
    } },
  })
  const runtime = await fixture.start()
  const original = (await runtime.request('state')).body.config.promptPresets
  const book = await runtime.request('worldbook-library', { purpose: 'image', name: '旅途', worldbook: { entries: [{ content: 'TRAVEL_RULE' }] } })
  assert.equal(book.status, 200, book.body.error)
  const save = async config => {
    const response = await runtime.request('config', { config })
    assert.equal(response.status, 200, response.body.error)
    return response.body.state.config
  }
  const storyPromptOverrides = { worldbookBookId: book.body.id, format: 'mixed', plannerExtra: 'CURRENT_EXTRA' }
  const saved = await save({ storyPromptOverrides })
  assert.deepEqual(saved.promptPresets, original)
  const input = { text: '旅人站在门前。', storyTarget: true }
  const plan = await runtime.request('prompt-plan', input)
  assert.equal(plan.status, 200, plan.body.error)
  assert.equal(plan.body.worldbook?.id, book.body.id)
  assert.match(systems.at(-1), /TRAVEL_RULE/)
  assert.match(systems.at(-1), /CURRENT_EXTRA/)
  assert.doesNotMatch(systems.at(-1), /TRAVEL_INK|DAILY_EXTRA/)
  assert.match(systems.at(-1), /LIGHT_RULE/)
  assert.doesNotMatch(systems.at(-1), /PRESET_RULE/)
  const preview = await runtime.request('prompt-preview', { storyTarget: true, text: plan.body.plans[0].prompts })
  assert.equal(preview.status, 200, preview.body.error)
  assert.equal(preview.body.result.target, 'illustration')
  assert.equal(preview.body.result.promptMode, 'mixed')
  assert.match(preview.body.result.positive, /paper cut/)
  assert.match(preview.body.result.positive, /INK_WASH/)
  await save({ storyPromptOverrides: { ...storyPromptOverrides, styleId: 'builtin:galgame-clean' } })
  const restyled = await runtime.request('prompt-preview', input)
  assert.match(restyled.body.result.positive, /Clean cel-shaded anime/)
  assert.doesNotMatch(restyled.body.result.positive, /INK_WASH/)

  const draft = await runtime.request('prompt-plan', { text: input.text, template: preset })
  assert.equal(draft.status, 200, draft.body.error)
  assert.equal(draft.body.worldbook, undefined)
  assert.match(systems.at(-1), /TRAVEL_INK/)
  assert.match(systems.at(-1), /PRESET_RULE/)
  assert.doesNotMatch(systems.at(-1), /TRAVEL_RULE/)
  await save({ storyPromptOverrides: null })
  assert.equal((await runtime.request('prompt-preview', input)).body.result.promptMode, 'natural')
  await save({ storyPromptOverrides })
  const switched = await save({ activePromptPreset: other.id })
  assert.equal(switched.activePromptPreset, other.id)
  const nextPlan = await runtime.request('prompt-plan', input)
  assert.equal(nextPlan.status, 200, nextPlan.body.error)
  assert.equal(nextPlan.body.worldbook, undefined)
  assert.doesNotMatch(systems.at(-1), /CURRENT_EXTRA|TRAVEL_INK|DAILY_EXTRA/)
  await save({ activePromptPreset: '', promptSystem: 'worldbook' })
  await runtime.request('prompt-plan', input)
  assert.match(systems.at(-1), /DAILY_EXTRA/)
  await save({ activePromptPreset: other.id, promptSystem: 'workbench' })
  assert.equal((await runtime.request('prompt-preview', input)).body.result.promptMode, 'natural')
})

test('an existing named worldbook is selected independently of the editor and reaches the illustration planner', async t => {
  const bookId = 'book-77179ca2-8a65-402f-8efd-50b1cc8c060a'
  const systems = []
  const fixture = await imagePluginFixture(t, {
    config: { promptSystem: 'worldbook', promptMode: 'structured', generationMode: 'text', plannerStrategy: 'original', worldbookBookId: bookId },
    llm: { async *stream({ system }) {
      systems.push(system)
      yield { type: 'text-delta', text: '<image><regex>旅人站在门前。</regex><prompts>旅人站在门前。</prompts></image>' }
    } },
  })
  const library = join(fixture.pluginRoot, 'format-worldbooks', 'library')
  const oldFile = join(library, bookId + '.json')
  await mkdir(library, { recursive: true })
  await writeFile(oldFile, JSON.stringify({ name: '旧版配图书', purpose: 'image', entries: [
    { content: 'EXISTING_IMAGE_RULE', activation: 'keywords', keywords: ['门前'] },
    { content: 'UNRELATED_IMAGE_RULE', activation: 'keywords', keywords: ['车站'] },
  ] }))
  const runtime = await fixture.start()
  const catalog = await runtime.request('worldbook-library?purpose=image')
  assert.deepEqual(catalog.body.books, [{ id: bookId, name: '旧版配图书' }])
  const created = await runtime.request('worldbook-library', { purpose: 'image', name: '第二本书', worldbook: { entries: [{ content: 'UNSELECTED_IMAGE_RULE' }] } })
  assert.equal(created.status, 200)
  assert.equal((await runtime.request('worldbook-library', { purpose: 'image', bookId: created.body.id, name: '编辑中的书' })).status, 200)
  const edited = await runtime.request('worldbook-entry', { bookId: created.body.id, index: 0, patch: { content: 'EDITED_UNSELECTED_RULE' } })
  assert.equal(edited.status, 200)
  assert.equal((await runtime.request('config', { config: { characterWorldbookBookId: bookId } })).status, 400)
  assert.equal((await runtime.request('config', { config: { worldbookEditorFormat: 'tags' } })).body.state.config.worldbookBookId, bookId)
  const input = { text: '旅人站在门前。', generationMode: 'text', forceFresh: true }
  assert.equal((await runtime.request('prompt-plan', input)).status, 200)
  assert.match(systems.at(-1), /EXISTING_IMAGE_RULE/)
  assert.doesNotMatch(systems.at(-1), /UNRELATED_IMAGE_RULE|EDITED_UNSELECTED_RULE/)
  const bundle = (await runtime.request('export-all', {})).body.bundle
  assert.equal(bundle.data.namedWorldbooks.find(item => item.id === bookId).document.name, '旧版配图书')
  await rm(oldFile)
  assert.equal((await runtime.request('prompt-plan', input)).status, 200)
  assert.doesNotMatch(systems.at(-1), /EXISTING_IMAGE_RULE|EDITED_UNSELECTED_RULE/)
  const imported = await runtime.request('import-all', { bundle })
  assert.equal(imported.status, 200, imported.body.error)
  const restored = await runtime.request('worldbook-export?format=structured&book=main')
  assert.deepEqual(restored.body.worldbook, bundle.data.formatWorldbooks.structured.main, 'restore keeps seed metadata and entry IDs used by upgrades')
  assert.equal(restored.body.worldbookBooks[0].entries[0].id, restored.body.worldbook.entries[0].id)
  assert.equal((await runtime.request('worldbook-export?bookId=' + bookId)).body.worldbook.name, '旧版配图书')
  assert.equal((await runtime.request('worldbook-import', { format: 'mixed', book: 'main', worldbook: { entries: [
    { content: 'PINNED_MIXED_RULE', backends: ['mixed'] },
  ] } })).status, 200)
  assert.equal((await runtime.request('worldbook-library?purpose=image&book=mixed:outfits')).status, 400)
  assert.equal((await runtime.request('config', { config: { worldbookBookId: 'mixed:main' } })).status, 200)
  assert.equal((await runtime.request('prompt-plan', input)).status, 200)
  assert.match(systems.at(-1), /PINNED_MIXED_RULE/)
  assert.doesNotMatch(systems.at(-1), /EXISTING_IMAGE_RULE/)
})

test('removing a named worldbook protects preset references, resets the active choice and archives the original', async t => {
  const fixture = await imagePluginFixture(t)
  const runtime = await fixture.start()
  const book = { purpose: 'image', name: '站台', worldbook: { entries: [{ content: '窗外有雨' }] } }
  const { id } = (await runtime.request('worldbook-library', book)).body
  const remove = { remove: true, purpose: 'image', bookId: id, expectedName: book.name }
  const preset = template('train', 'travel')
  preset.structure.blocks.unshift({ kind: 'output', title: '规则', format: 'natural', worldbookBookId: id })
  const save = config => runtime.request('config', { config })
  assert.equal((await save({ worldbookBookId: id, promptPresets: [preset] })).status, 200)
  assert.equal((await runtime.request('worldbook-library', remove)).status, 400)
  assert.equal((await runtime.request('worldbook-library', { ...remove, bookId: 'natural:main' })).status, 400)
  await save({ promptPresets: [], promptSystem: 'workbench', storyPromptOverrides: { worldbookBookId: id, plannerExtra: '远景' } })
  const original = await readFile(join(fixture.pluginRoot, 'format-worldbooks', 'library', id + '.json'))
  const result = await runtime.request('worldbook-library', remove)
  assert.equal(result.status, 200, result.body.error)
  assert.equal(result.body.state.config.worldbookBookId, '')
  assert.deepEqual(result.body.state.config.storyPromptOverrides, { plannerExtra: '远景' })
  assert.deepEqual((await runtime.request('worldbook-library?purpose=image')).body.books, [])
  const backup = join(fixture.pluginRoot, 'backups', 'format-worldbooks-deleted')
  const [file] = await readdir(backup)
  assert.deepEqual(await readFile(join(backup, file)), original)
  assert.equal((await save({ worldbookBookId: id })).status, 400)
})

test('worldbook styles keep the book and user collection, resolve per use and submit exactly the preview', async t => {
  const fixture = await imagePluginFixture(t, { config: {
    promptSystem: 'worldbook', worldbookBookId: 'natural:main', promptMode: 'natural', generationMode: 'text',
    imageBackend: 'openai', activeImageChannel: 'art', imageChannels: [{ id: 'art', provider: 'openai', baseUrl: 'https://image.test', authMode: 'none' }],
    stylePresets: [{ id: 'paper', name: '纸艺', artist: 'paper cut' }],
  } })
  const runtime = await fixture.start()
  const activePreset = 'builtin:galgame-clean'
  const saved = await runtime.request('config', { config: { activePreset } })
  assert.equal(saved.status, 200, saved.body.error)
  const config = await fixture.read('config.json')
  assert.equal(config.worldbookBookId, 'natural:main')
  assert.equal(config.promptSystem, 'worldbook')
  assert.equal(config.activePreset, activePreset)
  assert.deepEqual(config.stylePresets.map(item => item.id), ['paper'])

  const input = { text: 'a quiet classroom', usage: 'background', compare: 'style' }
  const preview = await runtime.request('prompt-preview', input)
  assert.equal(preview.status, 200, preview.body.error)
  const { result, comparison } = preview.body
  assert.match(result.positive, /Clean cel-shaded anime/)
  assert.match(result.positive, /composition and colour very clean/)
  assert.doesNotMatch(comparison.positive, /cel-shaded|composition and colour/)
  const submitted = []
  globalThis.fetch = async (_url, init) => {
    submitted.push(JSON.parse(init.body).prompt)
    return imageJson({ data: [{ b64_json: IMAGE_PNG.toString('base64') }] })
  }
  const job = await runtime.request('prompt-tryout', { ...input, token: result.token, requestId: 'e'.repeat(32) })
  assert.equal(job.status, 200, job.body.error)
  assert.equal((await runtime.terminal(job.body.job.id)).state, 'done')
  assert.deepEqual(submitted, [result.combined])

  const linked = { name: '旅人', structure: { format: 'natural', blocks: [
    { kind: 'scene', title: '画面' }, { kind: 'style', title: '画风', styleId: activePreset },
  ] } }
  const catalog = listPromptPresets({ ...config, promptPresets: [{ ...linked, id: 'traveler' }] })
  assert.equal(catalog.find(item => item.id === 'traveler')?.addsStyle, true)
  const figure = await runtime.request('prompt-preview', { text: 'a traveler', usage: 'figure', template: linked })
  assert.equal(figure.body.result.positive.match(/Clean cel-shaded anime/g)?.length, 1)
  assert.match(figure.body.result.positive, /style of the character reference sheet/)
  assert.doesNotMatch(figure.body.result.positive, /composition and colour very clean/)
  const alternate = await runtime.request('prompt-preview', { ...input, tryoutStyle: 'builtin:galgame-anime' })
  assert.match(alternate.body.result.positive, /empty background plate/)
  assert.doesNotMatch(alternate.body.result.positive, /Clean cel-shaded anime/)
})

test('automatic image plan reuse follows edits to the active worldbook', async t => {
  const text = 'A lantern hangs over the platform.'
  const turn = { gameId: 'worldbook-cache', turn: 1, text, textVersion: 'v1' }
  const prompts = [], systems = [], updates = []
  let settleTurn
  const runtime = await (await imagePluginFixture(t, {
    config: { promptSystem: 'worldbook', promptMode: 'mixed', plannerStrategy: 'original', plannerCount: 1,
      plannerEnabled: true, smartImageSelection: false, characterAutoUpdate: false,
      imageBackend: 'sdwebui', activeImageChannel: 'sd', imageChannels: [{ id: 'sd', provider: 'sdwebui', baseUrl: 'https://sd.example.test' }] },
    tavern: { apiVersion: 5, list: async () => [], onTurnSettled(callback) { settleTurn = callback }, promptSection() {},
      getTurn: async () => ({ ...turn, card: { id: 'worldbook-cache' } }),
      attach: async () => ({ id: crypto.randomUUID() }), update: async (_id, patch) => updates.push(patch.status) },
    llm: { async *stream({ system }) {
      systems.push(system)
      const lantern = system.includes('cobalt lantern') ? 'cobalt lantern' : 'amber lantern'
      yield { type: 'text-delta', text: `<image><regex>${text}</regex><prompts>${lantern} over a platform</prompts></image>` }
    } },
  })).start()
  globalThis.fetch = async (_url, init) => {
    prompts.push(JSON.parse(init.body).prompt)
    return imageJson({ images: [IMAGE_PNG.toString('base64')] })
  }
  const book = { format: 'mixed', book: 'main' }
  assert.equal((await runtime.request('worldbook-import', { ...book, worldbook: { name: 'Station rules',
    entries: [{ comment: 'Lantern color', content: 'Draw an amber lantern.', enabled: true, activation: 'always' }] } })).status, 200)
  async function draw(nextReadyCount) {
    settleTurn(turn)
    await t.waitFor(() => assert.equal(updates.filter(status => status === 'ready').length, nextReadyCount), { timeout: 8000 })
  }
  await draw(1)
  await draw(2)
  assert.equal(systems.length, 1)
  assert.equal((await runtime.request('worldbook-entry', { ...book, index: 0, patch: { content: 'Draw a cobalt lantern.' } })).status, 200)
  await draw(3)
  assert.equal(systems.length, 2)
  assert.match(systems[1], /cobalt lantern/)
  assert.doesNotMatch(systems[1], /amber lantern/)
  assert.match(prompts.at(-1), /cobalt lantern/)
})

test('an image-only ComfyUI graph can be imported for upscale and editing templates', async t => {
  const fixture = await imagePluginFixture(t)
  const runtime = await fixture.start()
  globalThis.fetch = async () => imageJson({})
  const result = await runtime.request('workflow-import', { name: 'Image-only edit', workflow: {
    '1': { class_type: 'LoadImage', inputs: { image: 'old.png' } },
    '2': { class_type: 'ImageScale', inputs: { image: ['1', 0], upscale_method: 'lanczos', width: 1024, height: 1024, crop: 'disabled' } },
    '3': { class_type: 'SaveImage', inputs: { images: ['2', 0], filename_prefix: 'edit' } },
  } })
  assert.equal(result.status, 200, JSON.stringify(result.body))
  const state = await runtime.request('state')
  const imported = state.body.workflows.find(item => item.file === 'workflows/' + result.body.file)
  assert.ok(imported && !imported.error, JSON.stringify(imported)); assert.equal(imported.referenceCapacity, 1)
})


test('the single modular default persists its target and generation follows that target rather than the previous channel', async t => {
 const channels=['a','b'].map(id=>({id,provider:'openai',name:id,baseUrl:'https://'+id+'.example.test/v1',model:id,authMode:'none'}))
 const fixture=await imagePluginFixture(t,{config:{promptSystem:'workbench',imageBackend:'openai',activeImageChannel:'a',imageChannels:channels,promptPresets:[],promptDefault:null,lockWorkflow:true}})
 const runtime=await fixture.start(),requests=[]
 globalThis.fetch=async(url)=>{requests.push(String(url));return imageJson({data:[{b64_json:IMAGE_PNG.toString('base64')}]})}
 const saved=await runtime.request('config',{config:{promptDefault:{name:'模块化模板',independent:true,structure:{format:'natural',targets:[{kind:'channel',id:'b'}],blocks:[{kind:'scene',title:'画面',text:''}]}}}})
 assert.equal(saved.status,200,JSON.stringify(saved.body))
 const state=await runtime.request('state');assert.deepEqual(state.body.config.promptDefault.structure.targets,[{kind:'channel',id:'b'}])
 const result=await runtime.request('jobs',{tag:'A quiet tea room, no people',generationMode:'text'})
 assert.equal(result.status,200,JSON.stringify(result.body))
 const job=await runtime.terminal(result.body.jobId||result.body.job?.id||result.body.id)
 assert.equal(job.state,'done',job.error);assert.equal(job.promptTemplate.id,'__default__')
 assert.ok(requests.some(url=>url.startsWith('https://b.example.test/')));assert.ok(!requests.some(url=>url.startsWith('https://a.example.test/')))
})
