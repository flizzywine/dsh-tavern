// 借用台词里的数据删除（StageScene lines[].marks）：投影处一次性检查引用是这句台词里逐字的一段（STAGE_BORROW_INVALID），
// 借用场景把标记带到这一页，数据删除模组按行 id 记揭开次数。真实舞台上的遮挡、点三下揭开在 stage-lease-marks-browser.test.mjs。
import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {leaseExtras} from '../tavern-plugin/packages/dsh-tavern-stage/lib/domain/stage-lease-projection.js'
import {createStageHandlers} from '../tavern-plugin/packages/dsh-tavern-stage/lib/rpc.js'
import {createRedactionExtension} from '../tavern-plugin/mods/redaction/host/extension.js'
const require = createRequire(import.meta.url)
const {leaseScene} = require('../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-scene.cjs')
const stageTextMarks = require('../tavern-plugin/packages/dsh-presentation-protocol/src/text-marks.cjs')
const redactionFeature = require('../tavern-plugin/mods/redaction/client/stage.cjs')

const assets = {boundPackIds:[], snapshots:[]}
const line = (marks, text = '异常编号 TA-17 的真名是「回声」。') => ({line:'l1', text, marks})

test('marks: words of their own line as written, kind bar or glitch or none; checked where the lease enters', () => {
  assert.doesNotThrow(() => leaseExtras(assets, {marks:[line([{quote:'TA-17'}, {quote:'回声', kind:'glitch'}, {quote:'真名', kind:'bar'}])]}))
  assert.doesNotThrow(() => leaseExtras(assets, {}), 'a lease without marks reads as before')
  const refused = (marks, why) => assert.throws(() => leaseExtras(assets, {marks}), {code:'STAGE_BORROW_INVALID'}, why)
  refused([line([{quote:'TA-18'}])], 'a quote its line does not hold')
  refused([line([{quote:'回 声'}])], 'not word for word')
  refused([line([{quote:''}])], 'empty')
  refused([line([{quote:'x'.repeat(41)}], 'x'.repeat(60))], 'longer than the director\'s quote')
  refused([line([{quote:'回声', kind:'blur'}])], 'another kind')
  refused([line([{quote:'回声', extra:1}])], 'a stray field')
  refused([line([])], 'no marks')
  refused([line(Array.from({length:17}, () => ({quote:'回声'})))], 'more than 16 on a line')
  refused([{line:'l1', marks:[{quote:'回声'}]}], 'no text')
  refused('回声', 'not a list')
})

test('getStageLeasePresentation refuses a mark its line does not hold, with the lease\'s own code', async () => {
  const own = {allowedPackIds:[], presentation:{available:() => true, async figureRows() { return [] }, async materialize(value) { return value }, async scene() { return {background:null} }}}
  const handlers = createStageHandlers({ctx:{}, readRoundView:async () => ({cardPath:'card', messages:[]}), figureRuntimes:{available:async () => true},
    assetRuntime:{revision:1, hasBindings:async () => true, consumer:async () => own, snapshot:async () => assets, leaseLibraryRowsNow:async () => []}})
  const lease = marks => handlers.getStageLeasePresentation({sessionId:'s', actors:[], scene:null, marks}, 'getStageLeasePresentation', false, {origin:'http://localhost'})
  assert.equal((await lease([line([{quote:'回声'}])])).status, 'ready')
  await assert.rejects(lease([line([{quote:'别的词'}])]), {code:'STAGE_BORROW_INVALID', message:/不在这句台词里/})
})

test('a leased line carries its marks to its page; the redaction mark draws them, taps kept by the line\'s id', () => {
  const scene = leaseScene({actors:[], lines:[{id:'l1', text:'真名是「回声」。', marks:[{quote:'回声'}]}, {id:'l2', text:'无事。'}]},
    {rows:[], normalizeEmotion:() => undefined, effects:require('../tavern-plugin/src/client/stage-effects.cjs')})
  assert.deepEqual(scene.pages[0].marks, [{quote:'回声'}])
  assert.equal(Object.hasOwn(scene.pages[1], 'marks'), false)
  // the redaction feature is the kind that draws a lease's marks: its params are the director command's (a kind only when given)
  const kind = redactionFeature.textMark({redaction:{RedactionMark:() => null, open:() => false}})
  assert.deepEqual(kind.lease({quote:'回声'}), {quote:'回声'})
  assert.deepEqual(kind.lease({quote:'回声', kind:'glitch'}), {quote:'回声', kind:'glitch'})
  const marks = scene.pages[0].marks.map((mark, index) => ({quote:mark.quote, params:kind.lease(mark), index, kind}))
  assert.deepEqual(stageTextMarks.textMarkPageRanges([scene.pages[0].text], 0, marks).map(row => [row.start, row.end, row.head, row.tail]), [[4, 6, true, true]])
})

test('the redaction service keeps a leased line\'s taps by its id, up to three, beside the rounds\' taps', async () => {
  const files = new Map()
  const profileData = {readJson:async name => structuredClone(files.get(name)), updateJson:async (name, fn) => { const next = fn(structuredClone(files.get(name))); if (next !== undefined) files.set(name, next) }}
  const {requests} = createRedactionExtension({profileData})
  assert.deepEqual(await requests.call('getStageRedactions', {sessionId:'s1'}), {status:'ready', turns:{}, lines:{}}, 'an old file without lines reads as none')
  await requests.call('tapStageRedaction', {sessionId:'s1', turn:3, source:'src', para:1, index:0})
  for (let i = 0; i < 4; i++) await requests.call('tapStageRedaction', {sessionId:'s1', line:'g1:l1', index:1})
  const read = await requests.call('getStageRedactions', {sessionId:'s1'})
  assert.deepEqual(read.lines, {'g1:l1':{1:3}}, 'three taps open it; a fourth changes nothing')
  assert.deepEqual(read.turns, {3:{source:'src', marks:{'1:0':1}}}, 'the rounds\' taps stay as they were')
  await requests.call('tapStageRedaction', {sessionId:'s1', turn:3, source:'src', para:1, index:0})
  assert.deepEqual((await requests.call('getStageRedactions', {sessionId:'s1'})).lines, {'g1:l1':{1:3}}, 'a round\'s tap keeps the lines')
  assert.equal((await requests.call('tapStageRedaction', {sessionId:'s1', line:'', index:0})).status, 'unavailable')
  assert.equal((await requests.call('tapStageRedaction', {sessionId:'s1', line:'x'.repeat(129), index:0})).status, 'unavailable')
})
