import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { TAVERN_PLUGIN_API_VERSION } from '../tavern-plugin/lib/domain/plugin-manifest.js'
import { readZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { registerCardMigrationTools } from '../tavern-plugin/lib/tools/card-migration.js'

test('tavern_audit_card 和 tavern_pack_dshcard 端到端校验、继承封面与打包', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-card-mig-'))
  try {
    const fr = createFileResourceStore({ dataRoot })
    await fr.ensure()

    // 写入测试原卡（带世界书与 1x1 PNG 封面）
    const cardJson = {
      kind: 'dsh-tavern-character-workspace',
      version: 1,
      raw: {
        spec: 'chara_card_v3',
        spec_version: '3.0',
        data: {
          name: '测试商战卡',
          description: '原始简介',
          first_mes: '开场白内容',
          creator: 'Tester',
          character_book: {
            entries: {
              0: { comment: '[mvu_update]变量更新', content: 'setvar("a", 1)', enabled: true, constant: true, keys: [] },
              1: { comment: '叙事指导', content: '保持克制与年代质感', enabled: true, constant: true, keys: [] },
              2: { comment: '80年代世界观', content: '改革开放初期背景', enabled: true, constant: false, keys: ['80s'] },
            },
          },
        },
      },
      meta: { id: 'card-test-1' },
    }
    const cardAbs = fr.absolute('cards/demo.json')
    await mkdir(path.dirname(cardAbs), { recursive: true })
    await writeFile(cardAbs, JSON.stringify(cardJson, null, 2))
    const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
    await fr.writeCardImage('cards/demo.json', tinyPng, cardJson)

    // 写入最小合法程序主导插件
    const pluginRel = 'materials/dshcard-demo/plugins/demo-sim'
    const pluginAbs = path.resolve(fr.absolute('materials/_probe'), '..', '..', pluginRel)
    await mkdir(pluginAbs, { recursive: true })
    await writeFile(path.join(pluginAbs, 'package.json'), JSON.stringify({
      name: 'demo-sim',
      version: '1.0.0',
      type: 'module',
      exports: { '.': './index.mjs', './client': './client.js' },
      dsh: { client: { platform: 'web', inject: ['dsh-tavern-plugin'] } },
    }, null, 2))
    await writeFile(path.join(pluginAbs, 'index.mjs'), `
      export const name = 'demo-sim'
      export const inject = ['tavern']
      export function apply(ctx) {
        const t = ctx.tavern
        if (t.capabilities?.gameMode !== 1 || t.apiVersion !== ${TAVERN_PLUGIN_API_VERSION}) return
        t.member({ name: 'director', title: '导演', system: 'sys', tools: [] })
        t.member({ name: 'choice-advisor', title: '顾问', system: 'sys', tools: [{ name: 'submit_choices', description: 'submit', parameters: { type: 'object', properties: {} }, execute: async () => ({ ok: true }) }] })
        t.gameMode({
          name: 'sim',
          title: '测试商战',
          version: 1,
          async create({ gameId, state, input, signal, agent }) {
            if (!gameId || state !== null || input !== null || !(signal instanceof AbortSignal) || typeof agent !== 'function') {
              throw new Error('缺少开局上下文')
            }
            signal.throwIfAborted()
            return { state: { step: 0, history: [{ id: 'init', step: 0, playerText: '', narration: '开场', executed: [], rejected: [], usedAi: false }] }, events: [] }
          },
          async advance({ state }) { return { state, events: [] } },
          async project({ state }) { return { state } },
        })
      }
    `)
    await writeFile(path.join(pluginAbs, 'client.js'), `
      window.__ModuleLoader__.load({
        id: 'demo-sim',
        factory: () => ({ name: 'demo-sim', inject: ['tavernUi'], apply(ctx) { const ui = ctx.tavernUi; const staged = null; ui.registerGameModeView({ name: 'sim', presentation: 'page', lobby: () => null, render: () => null }) } }),
      })
    `)

    const registered = {}
    registerCardMigrationTools({
      chatForSession: async () => ({ mode: 'card', cardPath: 'cards/demo.json' }),
      fileResources: fr,
      readCardWorkspace: async (p) => JSON.parse(await readFile(fr.absolute(p), 'utf8')),
      str: (v) => (v == null ? '' : String(v)),
      tools: { register: (t) => { registered[t.name] = t } },
    })

    // 1. 审计目录
    const a1 = await registered.tavern_audit_card.execute({ path: 'cards/demo.json' }, {})
    assert.equal(a1.name, '测试商战卡')
    assert.equal(a1.hasCover, true)
    assert.equal(a1.lorebookTotal, 3)
    assert.equal(a1.lorebookByCategory.mvu, 1)
    assert.equal(a1.lorebookByCategory.narrative, 1)
    assert.equal(typeof a1.mvuSurvey, 'string')
    assert.ok(a1.mvuSurvey.length > 0, 'tavern_audit_card 应包含合并后的 mvuSurvey 体检文本')

    // 2. 精读指定条目（不重复返回完整目录）
    const a2 = await registered.tavern_audit_card.execute({ path: 'cards/demo.json', readIndices: [1] }, {})
    assert.equal(a2.lorebook, undefined)
    assert.equal(a2.excerpts.length, 1)
    assert.match(a2.excerpts[0].content, /年代质感/)

    // 3. 一键打包（含语法检查、冒烟、红线断言、继承封面）
    const packed = await registered.tavern_pack_dshcard.execute({
      pluginDir: pluginRel,
      output: 'materials/dshcard-demo/测试商战卡.dshcard',
      gameMode: 'demo-sim:sim',
      title: '测试商战卡',
      sourceCard: 'cards/demo.json',
    }, {})
    assert.equal(packed.ok, true)
    assert.deepEqual(packed.members, ['director', 'choice-advisor'])
    assert.equal(packed.hasCover, true)
    assert.ok(packed.entries.includes('assets/icon/images/main.png'))

    const entries = readZipEntries(await readFile(packed.absolutePath))
    const outCard = JSON.parse(Buffer.from(entries.get('card.json')).toString('utf8'))
    assert.equal(outCard.data.extensions.dsh_tavern.gameMode, 'demo-sim:sim')
    assert.equal(outCard.data.first_mes, '开场白内容')
    assert.equal(outCard.data.assets[0].uri, 'embeded://assets/icon/images/main.png')
  } finally {
    await rm(dataRoot, { recursive: true, force: true })
  }
})

test('tavern_pack_dshcard 连续打包读取最新的间接依赖，校验失败时保留上一次的卡包', async t => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'dsh-card-repack-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const fr = createFileResourceStore({ dataRoot })
  await fr.ensure()
  const pluginDir = 'materials/repack'
  const dir = fr.absolute(pluginDir)
  await mkdir(dir, { recursive: true })
  const write = (file, text) => writeFile(path.join(dir, file), text)
  await write('package.json', JSON.stringify({ name: 'repack', version: '1.0.0', type: 'module' }))
  await write('client.js', `window.__ModuleLoader__.load({ id: 'repack', factory: () => ({ inject: ['tavernUi'], apply() {} }) })`)
  await write('index.mjs', `
    import { member } from './bridge.mjs'
    export const name = 'repack'
    export function apply({ tavern }) {
      tavern.member(member)
      tavern.gameMode({
        name: 'sim',
        create() { return { state: { history: [] } } },
        project({ state }) { return { state } },
      })
    }
  `)
  await write('bridge.mjs', "export { member } from './member.mjs'")
  const registered = {}
  registerCardMigrationTools({
    chatForSession: async () => ({ mode: 'card' }),
    fileResources: fr,
    str: v => String(v ?? ''),
    tools: { register: tool => { registered[tool.name] = tool } },
  })
  const pack = () => registered.tavern_pack_dshcard.execute({
    pluginDir, output: 'materials/repack.dshcard', gameMode: 'repack:sim', title: '重打包',
  }, {})

  await write('member.mjs', "export const member = { name: 'first' }")
  const first = await pack()
  assert.deepEqual(first.members, ['first'])
  const original = await readFile(first.absolutePath)
  await write('member.mjs', `
    import { parentPort } from 'node:worker_threads'
    parentPort?.postMessage({ progress: 1 })
    export const member = { name: 'second', tools: [{ name: 'speak' }] }
  `)
  await assert.rejects(pack(), /禁止注册 speak/)
  assert.deepEqual(await readFile(first.absolutePath), original)

  const fixed = "export const updated = { name: 'second' }"
  await write('bridge.mjs', "export { updated as member } from './member.mjs'")
  await write('member.mjs', fixed)
  const second = await pack()
  assert.deepEqual(second.members, ['second'])
  const entries = readZipEntries(await readFile(second.absolutePath))
  assert.equal(Buffer.from(entries.get('plugins/repack/member.mjs')).toString('utf8'), fixed)
})
