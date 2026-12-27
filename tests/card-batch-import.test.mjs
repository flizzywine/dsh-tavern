import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
const source = await readClientSource()
const start = source.indexOf('async function importCardFiles(')
const body = source.slice(start, source.indexOf('async function saveCardExport(', start))
const selectionStart = source.indexOf('function useTavernCardDrop(')
const selection = source.slice(selectionStart, source.indexOf('// No file filter on card import', selectionStart))
function setup(cardZip = null) {
  const state = { status: '', error: '', calls: [], loads: [], refreshes: 0 }
  const importing = { current: false }
  const rpc = async (_, { payload }) => {
    state.calls.push(payload.name)
    if (payload.name === 'bad.json') throw new Error('invalid card')
    if (payload.name === 'cancel.dshcard') throw Object.assign(new Error('cancelled'), { code: 'TAVERN_CARD_IMPORT_CANCELLED' })
    return { card: { path: payload.name, name: payload.name, duplicate: payload.name === 'existing.json' } }
  }
  const run = new Function('React', 'busy', 'importing', 'setBusy', 'setError', 'setImportStatus', 'rpc', 'notifyTavernDataChanged', 'refreshCards', 'loadCard',
    'importTavernCardFile', 'tavernCardAssetNotice', 'forkCardZip', 'setTransferStatus', 'splitCardFiles', 'playerErrorText', selection + body + '; return {run:importCardFiles, useDrop: () => useTavernCardDrop(importCardFiles)};')(
    React, false, importing, value => { state.busy = value }, value => { state.error = value }, value => { state.status = value },
    rpc, () => {}, async () => { state.refreshes++; state.error = '' }, async path => { state.loads.push(path) },
    async (file, call) => call('importCard', { payload: file }), () => '',
    cardZip, value => { state.transferStatus = value },
    async files => ({ cards: files.filter(file => !file.name.endsWith('.zip')), zips: files.filter(file => file.name.endsWith('.zip')) }),
    (_error, {fallback}) => fallback)
  let drop
  function DropTarget() {
    drop = run.useDrop().handlers
    return null
  }
  renderToStaticMarkup(React.createElement(DropTarget))
  return { state, run: run.run, drop, importing }
}

test('single import still opens the imported card; cancelling picker does nothing', async () => {
  const { state, run } = setup()
  await run([])
  assert.equal(state.refreshes, 0)
  await run([{ name: 'a.png' }])
  assert.deepEqual(state.loads, ['a.png'])
  assert.equal(state.transferStatus, '')
})

test('batch continues after failure and cancelled password, then refreshes once without opening a card', async () => {
  const { state, run } = setup()
  const names = ['bad.json', 'cancel.dshcard', 'existing.json', 'new.json']
  await run(names.map(name => ({ name })))
  assert.deepEqual(state.calls, names)
  assert.equal(state.refreshes, 1)
  assert.deepEqual(state.loads, [])
  assert.equal(state.error, 'bad.json：无法读取人物卡，请确认文件类型正确，或重新获取完整文件后再试。')
  assert.match(state.status, /已导入 1 张，1 张已在卡库中，1 个文件失败/)
  assert.match(state.status, /cancel\.dshcard：已取消/)
})

test('mixed selection imports cards and opens one interactive ZIP sheet', async () => {
  const opened = []
  const { state, run } = setup({ openFile: async file => { opened.push(file.name) } })
  await run(['one.zip', 'card.json', 'two.zip'].map(name => ({ name })))
  assert.deepEqual(state.calls, ['card.json'])
  assert.deepEqual(opened, ['one.zip'])
  assert.match(state.status, /其余 1 个请单独选择/)
})

test('a native card ZIP is recognized by its directory without a .charx filename', async () => {
  const start = source.indexOf('async function isCardZip(')
  const finish = source.indexOf('function cardZipServiceReady(', start)
  const split = new Function(source.slice(start, finish) + '; return splitCardFiles;')()
  const native = writeZipEntries([{ path: 'assets/x.png', content: 'image' }, { path: 'card.json', content: '{}' }])
  const pack = writeZipEntries([{ path: 'manifest.json', content: '{}' }])
  const { cards, zips } = await split([new File([native], 'renamed'), new File([pack], 'stage.zip')])
  assert.deepEqual(cards.map(file => file.name), ['renamed.charx'])
  assert.deepEqual(Buffer.from(await cards[0].arrayBuffer()), native)
  assert.deepEqual(zips.map(file => file.name), ['stage.zip'])
})

test('drop enters the same native card and ZIP flow as the picker, with the same named error', async () => {
  const opened = []
  const {state, drop} = setup({openFile: async file => { opened.push(file.name) }})
  let prevented = false
  drop.onDrop({preventDefault() { prevented = true }, dataTransfer:{types:['Files'], files:[{name:'bad.json'},{name:'card.dshcard'},{name:'one.zip'}]}})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(prevented, true)
  assert.deepEqual(state.calls, ['bad.json','card.dshcard'])
  assert.deepEqual(opened, ['one.zip'])
  assert.match(state.error, /^bad\.json：无法读取人物卡/)
})

// importTavernCardFile and the helpers after it, run with the page's globals given.
function importer(globals) {
  const start = source.indexOf('async function importTavernCardFile(')
  const body = source.slice(start, source.indexOf('/** What a card file brought', start))
  const names = Object.keys(globals)
  return new Function(...names, body + '; return importTavernCardFile;')(...names.map(name => globals[name]))
}
const page = (extra = {}) => ({
  fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true, uploadId: 'u' }) }),
  importTavernPasswordCard: run => run(undefined), beginTavernCardImportProgress: () => ({ update() {}, close() {} }), askTavernCardPassword: async () => null,
  askTavernCardPackWay: async () => assert.fail('no pack to decide about'), tavernCardPackDecisions: (packs, way) => Object.fromEntries(packs.map(pack => [pack.packId, way])), ...extra,
})

test('所有人物卡原样上传，CHARX 和 DSH 人物卡先预览素材包', async () => {
  const uploads = []
  const importFile = importer(page({ fetch: async (_url, { body: file }) => { uploads.push(file.name); return { ok: true, status: 200, json: async () => ({ ok: true, uploadId: 'u' }) } } }))
  const calls = []
  const call = async (method, args) => { calls.push([method, args.name]); return method === 'previewCardUpload' ? { card: { name: 'x', version: '' }, packs: [] } : {} }
  await assert.rejects(importFile({ name: 'unsupported.dshcard' + '.png' }, call), /卡包请使用/);
  const stages = []
  for (const item of ['a.png', 'b.JSON', 'c.charx', 'd.dshcard', 'e.vnpack', 'noext'].map(name => ({ name }))) await importFile(item, call, phase => stages.push([item.name, phase]))
  assert.deepEqual(calls, [['importCardUpload', 'a.png'], ['importCardUpload', 'b.JSON'], ['previewCardUpload', 'c.charx'], ['importCardUpload', 'c.charx'], ['previewCardUpload', 'd.dshcard'], ['importCardUpload', 'd.dshcard'], ['importCardUpload', 'e.vnpack'], ['importCardUpload', 'noext']])
  assert.deepEqual(uploads, ['a.png', 'b.JSON', 'c.charx', 'd.dshcard', 'e.vnpack', 'noext'])
  assert.deepEqual(stages.filter(([name]) => name === 'd.dshcard').map(([, phase]) => phase), ['正在上传卡包…', '正在读取卡包…', '正在导入素材…'])
})

test('浏览器分段发送超过 1 GiB 的卡包并把同一上传 ID 交给导入', async () => {
  const requests = [], calls = [], progress = []
  const file = { name: 'large.dshcard', size: 1024 ** 3 + 9, slice: (start, end) => ({ start, end }) }
  const importFile = importer(page({ fetch: async (endpoint, { body }) => {
    const { searchParams } = new URL(endpoint, 'http://tavern.test')
    assert.equal(searchParams.get('purpose'), 'card-archive')
    assert.equal(Number(searchParams.get('size')), file.size)
    assert.equal(Number(searchParams.get('offset')), body.start)
    assert.equal(searchParams.get('uploadId'), requests.length ? 'archive' : null)
    requests.push(body)
    return { status: 200, json: async () => ({ ok: true, uploadId: 'archive', size: body.end }) }
  } }))
  await importFile(file, async (method, { uploadId }) => {
    calls.push([method, uploadId])
    return { card: {}, packs: [] }
  }, phase => progress.push(phase))
  assert.equal(requests.length, 65)
  assert.deepEqual(requests.at(-1), { start: 1024 ** 3, end: file.size })
  assert.deepEqual(calls, [['previewCardUpload', 'archive'], ['importCardUpload', 'archive']])
  assert.ok(progress.includes('正在上传卡包… 100%'))
})

test('卡包分段上传失败时丢弃部分文件', async () => {
  const calls = []
  const file = { name: 'large.charx', size: 1024 ** 3 + 1, slice: (start, end) => ({ start, end }) }
  const importFile = importer(page({ fetch: async (_url, { body }) => {
    if (body.start) throw new Error('connection dropped')
    return { status: 200, json: async () => ({ ok: true, uploadId: 'archive', size: body.end }) }
  } }))
  await assert.rejects(importFile(file, async (method, args) => { calls.push([method, args.uploadId]) }), /connection dropped/)
  assert.deepEqual(calls, [['discardCardUpload', 'archive']])
})

test('a card carrying another version of an installed pack asks 完全替换 / 增量更新 first; 取消 discards the upload', async () => {
  const packs = [{ packId: 'p', title: '通用SE', choices: ['update', 'merge'], removed: [] }]
  let answer = 'merge'
  const importFile = importer(page({ askTavernCardPackWay: async (_file, staged) => { assert.deepEqual(staged.packs, packs); return answer } }))
  const calls = []
  const call = async (method, args) => { calls.push([method, args.packDecisions]); return method === 'previewCardUpload' ? { card: { name: 'k', version: '11-17' }, packs } : {} }
  await importFile({ name: 'k.dshcard' }, call)
  assert.deepEqual(calls, [['previewCardUpload', undefined], ['importCardUpload', { p: 'merge' }]])
  calls.length = 0; answer = null
  await assert.rejects(importFile({ name: 'k.dshcard' }, call), error => error.code === 'TAVERN_CARD_IMPORT_CANCELLED')
  assert.deepEqual(calls, [['previewCardUpload', undefined], ['discardCardUpload', undefined]])
})

test('an attached pack failure alone opens the import decision and only confirmation commits', async () => {
  const packNotices = ['素材包「通用环境音」未装入：雨声音频已损坏，请重新获取卡包']
  let answer = null
  const importFile = importer(page({ askTavernCardPackWay: async (_file, stage) => {
    assert.deepEqual(stage.packNotices, packNotices)
    return answer
  } }))
  const calls = [], file = { name: 'ambience.dshcard' }
  const call = async (method, args) => {
    calls.push([method, args])
    if (method === 'previewCardUpload') return { card: { name: '环境音卡' }, packs: [], packNotices }
    if (method === 'importCardUpload') return { card: { status: 'partial', libraryNotices: packNotices } }
  }
  await assert.rejects(importFile(file, call), { code: 'TAVERN_CARD_IMPORT_CANCELLED' })
  assert.deepEqual(calls.map(([method]) => method), ['previewCardUpload', 'discardCardUpload'])
  calls.length = 0; answer = 'update'
  const { card } = await importFile(file, call)
  assert.equal(card.status, 'partial')
  assert.equal(calls[1][1].acceptMissingPacks, true)
  assert.equal(calls[1][1].previewed, true)
})

test('shared importer keeps its loading dialog open until the host finishes, including callers with no progress callback', async () => {
  let opened = 0, closed = 0, finish
  const host = new Promise(resolve => { finish = resolve })
  const importFile = importer(page({ beginTavernCardImportProgress: () => { opened++; return { update() {}, close() { closed++ } } } }))
  const pending = importFile({ name: 'large.dshcard' }, method => method === 'previewCardUpload' ? { card: {}, packs: [] } : host)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(opened, 1); assert.equal(closed, 0)
  finish({ card: { path: 'cards/large.json' } })
  await pending
  assert.equal(closed, 1)
  await assert.rejects(importFile({ name: 'broken.dshcard' }, async method => { if (method === 'previewCardUpload') throw new Error('invalid archive') }), /invalid archive/)
  assert.equal(opened, 2); assert.equal(closed, 2)
})

for (const [label, reducedMotion, supportsAnimate] of [
  ['减少动态效果时', true, true],
  ['启用动画时', false, true],
  ['缺少动画 API 时', false, false],
]) {
  test(`${label}，导入人物卡后关闭进度对话框并立即刷新卡库`, async t => {
    const { window } = new JSDOM()
    t.after(() => window.close())
    const { document } = window
    const events = []
    window.HTMLDialogElement.prototype.showModal = function () { this.open = true }
    window.HTMLDialogElement.prototype.close = function () { this.open = false; events.push('close') }
    if (supportsAnimate) window.Element.prototype.animate = () => {
      events.push('animate')
      return { cancel() { events.push('cancel') } }
    }

    let error = '', status = ''
    const file = { name: 'card.png' }
    const globals = {
      document, dshReducedMotion: () => reducedMotion, busy: false, cardImporting: { current: false }, cardZip: null,
      setBusy() {}, setError: value => { error = value }, setCardImportStatus: value => { status = value },
      fetch: async (url, { body }) => {
        assert.equal(url, '/api/dsh-tavern/card-upload')
        assert.equal(body, file)
        return { json: async () => ({ ok: true, uploadId: 'upload' }) }
      },
      async call(method, { uploadId, name }) {
        assert.equal(method, 'importCardUpload')
        assert.equal(uploadId, 'upload')
        assert.equal(name, file.name)
        assert.equal(document.querySelector('dialog')?.open, true)
        events.push('imported')
        return { card: { path: 'cards/card.json' } }
      },
      async refresh(fields) { assert.deepEqual(fields, ['cards']); events.push('refresh') },
      notifyDataChanged(fields) { assert.deepEqual(fields, ['cards']); events.push('notify') },
      playerErrorText(error, { fallback }) { events.push(error.message); return fallback },
    }
    const progressStart = source.indexOf('function beginTavernCardImportProgress(')
    const importStart = source.indexOf('async function importTavernCardFile(')
    const pickerStart = source.indexOf('async function refreshImportedCards(')
    const importPickedCards = new Function(...Object.keys(globals),
      source.slice(progressStart, source.indexOf('async function importTavernPasswordCard(', progressStart))
      + source.slice(importStart, source.indexOf('// No file filter on card import', importStart))
      + source.slice(pickerStart, source.indexOf('async function newCardConversation(', pickerStart))
      + '; return importPickedCards;')(...Object.values(globals))

    await importPickedCards([file])
    const animated = supportsAnimate && !reducedMotion
    assert.deepEqual(events, animated ? ['animate', 'imported', 'cancel', 'close', 'refresh', 'notify'] : ['imported', 'close', 'refresh', 'notify'])
    assert.equal(document.querySelector('dialog'), null)
    assert.equal(error, '')
    assert.equal(status, '已导入 1 张')
  })
}
