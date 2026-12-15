// The figure's 「编辑」 and 「生图」 pages generate through one flow — one batch plan
// (genOutfitPlan), one heading tool (GenOutfitTool) and one ✕｜✓ decision on a tile (GenTileDecide), all in asset-pack-gen-ui.js.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'

const require = createRequire(import.meta.url)
const read = file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8').then(source => source.replace(/\r\n/g, '\n'))

async function stageViews() {
  const entry = await read('packages/dsh-tavern-stage/src/client/asset-pack-views-module.js')
  const start = entry.indexOf('function createStageAssetPackViews(core) {'), end = entry.indexOf('export {createStageAssetPackViews};', start)
  const sources = {
    __STAGE_CARD_STAGE_MODE__: 'packages/dsh-presentation-protocol/src/card-stage-mode.cjs',
    __STAGE_ASSET_PACK_GEN_UI__: 'packages/dsh-tavern-stage/src/client/asset-pack-gen-ui.js',
    __STAGE_ASSET_PACK_CARD_UI__: 'packages/dsh-tavern-stage/src/client/asset-pack-card-ui.js',
    __STAGE_ASSET_PACK_ENGINE_UI__: 'packages/dsh-tavern-stage/src/client/asset-pack-engine-ui.js',
    __STAGE_MOD_MANAGER__: 'packages/dsh-tavern-stage/src/client/mod-manager.js',
  }
  let factory = entry.slice(start, end)
  for (const [token, file] of Object.entries(sources)) factory = factory.replace(token, await read(file))
  const create = new Function('"use strict";\n' + factory + '\nreturn createStageAssetPackViews;')()
  // A plain element tree: {type, props, children}; helpers of the core are small stand-ins for the slots used here.
  const createElement = (type, props, ...children) => ({type, props: props || {}, children: children.flat()})
  const IconButton = props => props, Spinner = () => null
  const given = {React: {memo: view => view, createElement, Fragment: 'fragment',
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}], useEffect() {}}, h: createElement, IconButton, Spinner,
    directorCommands: require('../tavern-plugin/packages/dsh-presentation-protocol/src/director-commands.cjs'),
    emotionMapped: (kind, outfit, manifest, id) => !!outfit.stills?.[id],
    outfitEmotionRows: figure => figure.emotions,
    emotionState: (outfit, manifest, id) => manifest.emotions[id],
    outfitImageId: (outfit, id) => id,
    spriteSlotTakesStill: (outfit, manifest, id) => !outfit.talking?.includes(id)}
  const names = new Proxy(given, {get: (target, name) => Object.hasOwn(target, name) ? target[name] : () => null})
  return {views: create(names), IconButton}
}

const fakeGen = (overrides = {}) => ({jobFor: () => null, pending: {}, errors: {}, adoptErrors: {}, adopting: {}, avatarNotices: () => null,
  after: new Set(), progress: null, jobs: [], ...overrides})
const figure = {id: 'hero', emotions: [{id: 'calm', label: '平和'}, {id: 'joy', label: '喜悦'}, {id: 'sad', label: '悲伤'}, {id: 'shy', label: '害羞'}, {id: 'talk', label: '说话'}]}
const rows = figure.emotions
// calm: 立绘 + 头像; joy: 立绘 only; sad: nothing; shy: nothing but 回退; talk: a talking 立绘 without 头像.
const outfit = {key: 'daily', label: '日常', defaultEmotion: 'calm', stills: {calm: 'h1', joy: 'h2', talk: 'h3'}, avatars: {calm: 'a1'}, fallbackEmotions: ['shy'], talking: ['talk']}

test('a 差分 with a request in flight or waiting is left alone; waiting pictures feed 全部采用; a batch counts only for its outfit', async () => {
  const {views} = await stageViews()
  const jobs = {'sprite/hero/daily/sad': {jobId: 'j1', status: 'running', createdAt: 1, target: {kind: 'sprite'}},
    'avatar/hero/daily/joy': {jobId: 'j2', status: 'candidate', createdAt: 2, target: {kind: 'avatar'}}}
  const key = t => [t.kind, t.figureId, t.outfitKey, t.emotionId].join('/')
  const gen = fakeGen({jobFor: t => jobs[key(t)] || null, progress: {done: 1, total: 3, keys: ['sprite/hero/daily/sad']}})
  const plan = views.genOutfitPlan(gen, 'p', figure, outfit, null, rows)
  assert.deepEqual(plan.todo.map(r => r.id), ['talk'])
  assert.deepEqual(plan.waiting.map(j => j.jobId), ['j2'])
  assert.deepEqual(plan.progress, gen.progress)
  const other = views.genOutfitPlan(gen, 'p', figure, {...outfit, key: 'swim'}, null, rows)
  assert.equal(other.progress, null)
})

test('a waiting picture is decided by the one ✕｜✓ pill; 不要 drops every waiting picture of the tile, ✓ adopts them', async () => {
  const {views} = await stageViews()
  const rejected = [], adopted = []
  const gen = fakeGen({reject: job => { rejected.push(job.jobId); return Promise.resolve() }})
  const cells = [{state: 'candidate', job: {jobId: 's'}}, {state: 'idle'}, {state: 'candidate', job: {jobId: 'a'}}]
  const buttons = () => {
    const pill = views.GenTileDecide({gen, cells, label: '「喜悦」新图', id: 'joy', run: fn => fn(), acceptAll: jobs => adopted.push(...jobs.map(j => j.jobId))})
    return pill.type(pill.props).children
  }
  gen.adopting.a = true
  assert.deepEqual(buttons().map(button => button.props.disabled), [true, true])
  delete gen.adopting.a
  const [no, yes] = buttons()
  assert.deepEqual([no.props.disabled, yes.props.disabled], [false, false])
  no.props.onClick(); yes.props.onClick()
  assert.deepEqual(rejected, ['s', 'a'])
  assert.deepEqual(adopted, ['s', 'a'])
  assert.equal(views.GenTileDecide({gen, cells: [{state: 'running'}], label: '', id: 'joy', run() {}, acceptAll() {}}), null)
})

test('the expression menu regenerates the right image and passes the expression to both avatar actions', async () => {
  const {views} = await stageViews()
  const calls = []
  const daily = {...outfit, avatars: {sad: 'face'}, sprite: {manifestKey: 'daily', assets: {'joy.png': 'h2'}}}
  const pack = {manifest: {id: 'p'}, sprites: {daily: {emotions: {joy: {stage: {src: 'joy.png'}}}}}}
  const gen = fakeGen({openDialog: ({kind, emotionId}, {mode}) => calls.push([mode, kind, emotionId])})
  const tab = views.FigureGenTab({gen, pack, figure: {...figure, outfits: [daily]}, outfit: daily,
    cropAvatar: id => calls.push(['crop', id]), uploadAvatar: id => calls.push(['upload', id])})
  const wall = tab.children.flatMap(child => child?.children || []).find(child => child?.props?.role === 'list')
  const menu = id => {
    const tile = wall.children.find(child => child.props.row.id === id)
    const popover = tile.type(tile.props).children.find(child => child?.props?.content)
    return popover.props.content(() => {}).children.filter(Boolean)
  }
  const labels = items => items.map(item => item.children.at(-1).children[0])
  const items = menu('joy')
  assert.deepEqual(labels(items), ['查看大图', '下载', '重新生成', '设为默认', '设为头像', '上传头像'])
  for (const i of [2, 4, 5]) items[i].props.onClick()
  assert.deepEqual(calls, [['redraw', 'sprite', 'joy'], ['crop', 'joy'], ['upload', 'joy']])
  assert.deepEqual(labels(menu('sad')), ['查看大图', '下载', '重新生成', '设为默认', '上传头像'])
})
