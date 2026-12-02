// A card's 画风 (or any preset style) closes the subject of a draw_image picture: the per-person lines the planner's
// drawing compiles to come before it, so no figure description follows the style text. 12-01: the people's lines
// (with their anime tags) followed the 三角机构 style and the pictures came out in plain anime style.
import test from 'node:test'
import assert from 'node:assert/strict'
import { compileChannelJob, compileJob } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/index.js'
import { registerPromptPreset, withCardStyle } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'
import { readDrawImage, compileDrawImage } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/draw-image.js'
import { drawImageTool } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/draw-image-tool.js'

const STYLE = 'Comic house style, hand-inked contour lines, flat cel colour'
const unregister = registerPromptPreset({ id: 'card-test.house', name: '测试画风', naturalPositive: STYLE, tagPositive: 'comic style, ink lines', positive: STYLE })
test.after(() => unregister())

const channel = provider => ({ id: 'test', provider, baseUrl: 'https://image.test', model: 'm', apiKey: 'k', options: {} })
const cast = [
  { prompt: '画面左侧的第1人。pink eyes, official art。捧着牛奶', centers: '0.250,0.5', uc: '' },
  { prompt: '画面右侧的第2人。red eyes, official art。看着窗外', centers: '0.750,0.5', uc: 'bad hands' },
]
const params = { drawImage: true, tag: '半身。2人入镜。桌游吧，靠窗的木桌', rawTag: '半身。2人入镜。桌游吧，靠窗的木桌', size: '832x1216', characters: cast }

test('long character prompts keep every action before the card style', () => {
  const config = withCardStyle({ imageBackend: 'openai', promptMode: 'natural', sizes: {} }, 'card-test.house')
  const tag = 'scene detail '.repeat(1000) + 'TRUNCATED_SCENE_END'
  const actions = ['HOLDS_THE_MAP', 'POINTS_AT_THE_DOOR', 'OPENS_THE_WINDOW', 'PICKS_UP_THE_LANTERN']
  const characters = actions.map(action => ({ prompt: 'descriptive detail '.repeat(190) + action }))
  const job = compileChannelJob({ params: { ...params, tag, rawTag: tag, characters }, config,
    definitions: { characters: [] }, channel: channel('openai') })

  assert.ok(job.positive.startsWith('scene detail '))
  assert.doesNotMatch(job.positive, /TRUNCATED_SCENE_END/)
  const styleAt = job.positive.indexOf(STYLE)
  for (const action of actions) {
    const at = job.positive.indexOf(action)
    assert.ok(at >= 0 && at < styleAt, action + ' should appear before the card style')
  }
  assert.equal(job.positive.split(STYLE).length, 2)
})

for (const promptSystem of ['worldbook', 'workbench']) {
  test('natural channel (' + promptSystem + '): the card style comes after the scene and every person', () => {
    const config = withCardStyle({ imageBackend: 'openai', promptMode: 'natural', promptSystem, traitMode: 'default', sizes: {} }, 'card-test.house')
    const job = compileChannelJob({ params, config, definitions: { characters: [] }, channel: channel('openai') })
    const at = job.positive.indexOf(STYLE)
    assert.ok(at > 0, job.positive)
    for (const person of cast) assert.ok(job.positive.indexOf(person.prompt) >= 0 && job.positive.indexOf(person.prompt) < at, job.positive)
    assert.ok(job.positive.indexOf(params.tag) < job.positive.indexOf(cast[0].prompt))
    assert.equal(job.positive.split(STYLE).length, 2, 'the style is given once')
    assert.match(job.negative, /bad hands/)
  })
}

test('ComfyUI tag workflow: the style tags follow the people too', () => {
  const workflow = { id: 'w', prompt: { 1: { class_type: 'CLIPTextEncode', inputs: { text: '' } }, 2: { class_type: 'CLIPTextEncode', inputs: { text: '' } } },
    bindings: { positive: [{ node: '1', input: 'text' }], negative: [{ node: '2', input: 'text' }] } }
  const config = withCardStyle({ imageBackend: 'comfyui', promptMode: 'tags', traitMode: 'default', sizes: {} }, 'card-test.house', { workflow })
  const job = compileJob({ workflow, params: { ...params, tag: 'game bar, wooden table', rawTag: 'game bar, wooden table',
    characters: [{ prompt: 'pink eyes, holding milk', uc: '' }] }, config, definitions: { characters: [] } })
  const text = job.prompt[1].inputs.text
  assert.ok(text.indexOf('holding milk') < text.indexOf('comic style'), text)
})

// 12-01: the gallery showed the scene description cut off as a picture's title; the title is the planner's short picture name.
test('a drawing is titled by its short picture name, never by its scene', async () => {
  assert.ok(drawImageTool.parameters.required.includes('title'))
  const paragraphs = [{ para: 1, text: '两人在电梯里。' }]
  const scene = '上午十点的商业大道路口，阳光明亮，柏油马路上车流不息'
  const plan = readDrawImage({ after: 1, title: '一条线的两端', scene }, paragraphs, { characters: [] })
  const compiled = await compileDrawImage(plan, { characters: [] }, { mode: 'natural', backend: 'openai', acceptsChinese: true, traitMode: 'default',
    outfitsFor: () => [], characterTags: () => ({ tags: [], negative: [] }) })
  assert.equal(compiled.title, '一条线的两端')
  assert.throws(() => readDrawImage({ after: 1, scene }, paragraphs, { characters: [] }), /title 需要填写/)
  assert.throws(() => readDrawImage({ after: 1, title: scene, scene }, paragraphs, { characters: [] }), /简短的画面名/)
})

test('NovelAI keeps its people as separate character prompts', () => {
  const config = withCardStyle({ imageBackend: 'novelai', promptMode: 'tags', traitMode: 'default', sizes: {} }, 'card-test.house')
  const job = compileChannelJob({ params, config, definitions: { characters: [] }, channel: channel('novelai') })
  assert.equal(job.characters.length, 2)
  assert.doesNotMatch(job.positive, /捧着牛奶/)
})
