// A world book save the server rejects on a validator (asset-pack-json.js fail: a TypeError with code and field path) says
// which part of the card was rejected and why, end to end: the RPC reply carries the path, the 世界书编辑 page keeps the
// error object, and the player line names the part in Chinese while the raw text (console, 最新错误) keeps the path.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { registerTavernHttpRoutes } from '../tavern-plugin/lib/http/routes.js'
import { shape } from '../tavern-plugin/packages/dsh-presentation-protocol/src/asset-pack-json.js'
import { mountWorldBookDetail } from './fixtures/worldbook-detail-vm.mjs'
import { createCardPreparation } from '../tavern-plugin/lib/domain/card-preparation.js'
import { validateCardText } from '../tavern-plugin/lib/domain/card-validation.js'

// 12-17 live: a card Agent wrote extensions.dsh_tavern = {…, dialogue:true, stage:false} into the card file with a script
// (its tool had refused the same value). The static check passed it, and from then on every save of that card — each world
// book field from the page and the Agent's lorebook tool — was refused with a bare “Expected object”.
const BROKEN = { schemaVersion: 1, assetBindings: { boundPackIds: [] }, dialogue: true, stage: false }
function storedCard(dsh_tavern, { wrapped = true } = {}) {
  const data = { name: '修学旅行', first_mes: '早', extensions: { dsh_tavern }, character_book: { name: '书', entries: [{ id: 0, keys: ['京都'], secondary_keys: [], comment: '地点', content: '清水寺', constant: false, enabled: true }] } }
  return { kind: 'dsh-tavern-character-workspace', version: 1, raw: wrapped ? { spec: 'chara_card_v3', spec_version: '3.0', data } : data, meta: { id: 'c', importedAt: 1, revisionHistory: [] } }
}

const packUi = await readFile(new URL('../tavern-plugin/src/client/asset-pack-ui.js', import.meta.url), 'utf8')
const helper = packUi.slice(packUi.indexOf('const PLAYER_ERRORS='), packUi.indexOf('function createAssetPackUI('))
function validatorError(value, path) {
  try { shape(value, ['enabled', 'switches'], [], path) } catch (error) { return error }
  assert.fail('the validator accepted ' + JSON.stringify(value))
}

test('a card whose stored extension is invalid refuses every save with the card field and reason; the static check reports the same', () => {
  const prep = createCardPreparation({ id: () => 'c', now: () => 2 })
  const edits = {
    title: { worldBookOperations: [{ op: 'update', ref: 'entry:0', patch: { comment: '新标题' } }] },
    status: { worldBookOperations: [{ op: 'update', ref: 'entry:0', patch: { enabled: true, constant: true } }] },
    channel: { worldBookOperations: [{ op: 'update', ref: 'entry:0', patch: { channel: 'system' } }] },
    triggers: { worldBookOperations: [{ op: 'update', ref: 'entry:0', patch: { primaryKeys: ['清水寺'] } }] },
    secondary: { worldBookOperations: [{ op: 'update', ref: 'entry:0', patch: { secondaryKeys: ['参道'] } }] },
    content: { worldBookOperations: [{ op: 'update', ref: 'entry:0', patch: { content: '新内容' } }] },
    card: { patch: { first_mes: '晚' } },
    raw: { rawOperations: [{ op: 'set', path: '/data/extensions/dsh_tavern', value: BROKEN }] }
  }
  for (const [label, edit] of Object.entries(edits)) {
    const card = storedCard(label === 'raw' ? { schemaVersion: 1, assetBindings: { boundPackIds: [] }, stage: { enabled: true } } : BROKEN)
    assert.throws(() => prep.update({ kind: 'card', card, ...edit }), error => {
      assert.equal(error.message, '人物卡字段 /data/extensions/dsh_tavern/stage 不合格：Expected object', label)
      assert.equal(error.code, 'INVALID_ASSET_PACK'); assert.equal(error.path, '$.dsh_tavern.stage')
      return true
    }, label)
  }
  // a card without the data wrapper names its own pointer
  assert.throws(() => prep.update({ kind: 'card', card: storedCard(BROKEN, { wrapped: false }), patch: { first_mes: '晚' } }), /^TypeError: 人物卡字段 \/extensions\/dsh_tavern\/stage 不合格：Expected object$/)
  // the same card repaired the way the page writes “bubbles on, stage off” saves every field
  const repaired = { schemaVersion: 1, assetBindings: { boundPackIds: [] }, stage: { dialogue: true, stage: false } }
  for (const [label, edit] of Object.entries(edits)) if (label !== 'raw') assert.equal(prep.update({ kind: 'card', card: storedCard(repaired), ...edit }).changed, true, label)
  // the static check (tavern_validate_card, and the check after each Agent save) reports what a save would refuse
  const checked = validateCardText(JSON.stringify(storedCard(BROKEN)))
  assert.equal(checked.valid, false)
  assert.deepEqual(checked.errors, [{ path: '/raw/data/extensions/dsh_tavern/stage', message: '人物卡字段 /data/extensions/dsh_tavern/stage 不合格：Expected object' }])
  assert.deepEqual(validateCardText(JSON.stringify(storedCard(BROKEN).raw)).errors.map(error => error.path), ['/data/extensions/dsh_tavern/stage'])
  assert.deepEqual(validateCardText(JSON.stringify(storedCard(BROKEN, { wrapped: false }).raw)).errors.map(error => error.path), ['/extensions/dsh_tavern/stage'])
  assert.equal(validateCardText(JSON.stringify(storedCard(repaired))).valid, true)
  assert.equal(validateCardText(JSON.stringify(storedCard(undefined))).valid, true, 'a card without the extension')
})

test('an RPC rejected by a validator answers with the rejected field path; other errors carry none', async () => {
  let handler, thrown
  const server = { register(spec) { if (spec.path === '/api/dsh-tavern') handler = spec.handler; return () => {} } }
  registerTavernHttpRoutes({ ctx: { get: name => name === 'connection' ? { requestRejection: () => undefined } : server, effect: fn => fn() }, str: String,
    performanceDiagnostics: { http() {} }, fontLibrary: { serve: async () => false }, runtimeReadiness: Promise.resolve({ ok: true }),
    dispatch: async () => { throw thrown } })
  async function call() {
    let body = ''
    await handler({ url: '/api/dsh-tavern/updateWorldBook', method: 'POST', headers: { host: 'localhost:43120', origin: 'http://localhost:43120', 'sec-fetch-site': 'same-origin' },
      async *[Symbol.asyncIterator]() { yield Buffer.from('{}') } }, { writeHead() {}, end(value) { body = String(value) } })
    return JSON.parse(body)
  }
  thrown = validatorError(null, '$.dsh_tavern.stage.switches')
  assert.deepEqual(await call(), { ok: false, error: 'Expected object', errorCode: 'INVALID_ASSET_PACK', errorPath: '$.dsh_tavern.stage.switches' })
  thrown = new Error('世界书条目不存在: entry:9')
  assert.deepEqual(await call(), { ok: false, error: '世界书条目不存在: entry:9' })
})

test('the player line names the card part and the reason in Chinese; the path stays in the console text', () => {
  const warned = []
  const ctx = vm.createContext({ console: { warn: (...args) => warned.push(args.join(' ')) } })
  vm.runInContext(helper + ';this.say=playerErrorText', ctx)
  const rejected = (message, path, code = 'INVALID_ASSET_PACK') => Object.assign(new TypeError(message), { code, path })
  assert.equal(ctx.say(rejected('Expected object', '$.dsh_tavern.stage.switches')), '卡的舞台设置里有一项格式不对（应是一组设置），这次修改没有保存')
  assert.equal(ctx.say(rejected('人物卡字段 /data/extensions/dsh_tavern/stage 不合格：Expected object', '$.dsh_tavern.stage')), '卡的舞台设置里有一项格式不对（应是一组设置），这次修改没有保存', 'the card-write message with its pointer')
  assert.equal(ctx.say(rejected('Expected object', '$.dsh_tavern.assetBindings')), '卡绑定的素材包里有一项格式不对（应是一组设置），这次修改没有保存')
  assert.equal(ctx.say(rejected('Unknown field', '$.dsh_tavern.stage.dialog', 'UNKNOWN_FIELD')), '卡的舞台设置里有一项这个版本不认识，这次修改没有保存')
  assert.equal(ctx.say(rejected('Invalid integer', '$.dsh_tavern.openings.items')), '卡的开场设置里有一项格式不对（应是整数），这次修改没有保存')
  assert.ok(warned.includes('dsh-tavern: INVALID_ASSET_PACK: Expected object @ $.dsh_tavern.stage.switches'), warned.join('\n'))
  // a path outside the card's parts (an asset pack's own fields) keeps the code's words
  assert.equal(ctx.say(rejected('Expected object', '$.figures.0')), '素材内容没有通过检查，请检查条目和它引用的素材')
  // a plain message without a path is unchanged
  assert.equal(ctx.say(new Error('Expected object')), '出错了，请稍后再试')
})

test('世界书编辑 keeps the rejected error itself (code and path) for every field save, and drops the rejected patch', async () => {
  const entries = [{ ref: 'entry:1', comment: '音乃木坂学院', content: '学校', constant: false, enabled: true, primaryKeys: ['音乃木坂', '学院', '学校'], secondaryKeys: [], channelInherited: true }]
  const errors = [], rejection = Object.assign(new TypeError('Expected object'), { code: 'INVALID_ASSET_PACK', path: '$.dsh_tavern.stage.switches' })
  const page = mountWorldBookDetail({ displayName: 'LoveLive!', channel: 'auto', entries }, {
    props: { record: { source: { kind: 'card', cardPath: 'cards/LoveLive.json' }, view: { displayName: 'LoveLive!', channel: 'auto', entries } } },
    rpc: async () => { throw rejection },
    setError: value => errors.push(value)
  })
  const field = label => page.nodes().find(node => node.tag === page.ui.InlineField && node.props.label === label)
  const lamp = page.nodes().find(node => node.tag === page.ui.LampMenu && node.props.named === true)
  const text = page.nodes().find(node => node.tag === page.components.WorldBookEntryText)
  const saves = [
    () => field('标题').props.onCommit('新标题'),
    () => lamp.props.onChange('constant'),
    () => field('注入通道').props.onCommit('system'),
    () => field('触发词').props.onCommit(['音乃木坂']),
    () => field('二级触发词').props.onCommit(['μ\'s']),
    () => text.props.onCommit('新内容')
  ]
  for (const save of saves) {
    await save()
    const reported = errors.filter(Boolean).at(-1)
    assert.equal(reported, rejection, 'the page keeps the error object, not its text')
  }
  const sent = JSON.parse(JSON.stringify(page.calls.filter(([method]) => method === 'updateWorldBook').map(([, args]) => args.update.operations[0].patch)))
  assert.deepEqual(sent, [{ comment: '新标题' }, { enabled: true, constant: true }, { channel: 'system' }, { primaryKeys: ['音乃木坂'] }, { secondaryKeys: ['μ\'s'] }, { content: '新内容' }])
  // every rejected patch left the draft: the entry reads as before
  const shown = page.nodes().find(node => node.tag === page.ui.InlineField && node.props.label === '标题')
  assert.equal(shown.props.value, '音乃木坂学院')
})
