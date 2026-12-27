import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registerJsonResourceTool } from '../tavern-plugin/lib/tools/json-resource.js'

function createHarness(initialFiles = {}) {
  const files = { ...initialFiles }
  let registered = null
  const tools = { register(tool) { registered = tool } }
  const bindings = {}

  registerJsonResourceTool({
    activeTurnOf: () => 1,
    chatForSession: async () => ({ id: 'c1', cardPath: 'cards/demo.json' }),
    checkCard: async () => ({ valid: true, errors: [], warnings: [] }),
    fileResources: {
      readText: async p => {
        if (!(p in files)) throw new Error('missing: ' + p)
        return files[p]
      },
      writeWorking: async (p, text) => {
        files[p] = text
      },
      copyCard: async (src, name) => {
        const dest = `cards/${name}.json`
        files[dest] = files[src]
        return { path: dest, sourcePath: src, imageCopied: true }
      },
    },
    str: v => (v == null ? '' : String(v)),
    tools,
    turnOrchestrator: {
      saveChanges: async ({ fields }) => {
        const p = `cards/${fields.name}.json`
        files[p] = JSON.stringify({
          kind: 'card',
          version: 1,
          raw: { spec: 'chara_card_v3', spec_version: '3.0', data: { name: fields.name, description: '', first_mes: '', alternate_greetings: [], tags: [], character_book: { name: '', entries: [] } } },
          meta: {},
        }, null, 2)
        return { path: p }
      },
    },
    worldBooks: {
      binding: async cardPath => bindings[cardPath] || null,
      associations: async ({ path }) => Object.entries(bindings).filter(([, b]) => (b?.sources || []).some(s => s.path === path)).map(([cardPath]) => ({ cardPath })),
      setBindings: async (cardPath, sources) => { bindings[cardPath] = { version: 2, sources } },
    },
  })

  return { tool: registered, files, bindings }
}

test('tavern_json outline, batch read, search, textPatch, replaceAll and isolateWorldbook', async () => {
  const card = {
    kind: 'card',
    version: 1,
    raw: {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: '测试角色',
        description: '住在青岚镇的掌柜。',
        first_mes: '第一段青瓷茶盏。\n\n第二段删除句。保留句。',
        alternate_greetings: ['备选一'],
        tags: ['古风'],
        character_book: {
          name: '测试书',
          entries: [
            { id: 0, comment: '青岚镇', keys: ['青岚镇'], content: '青岚镇多雨。', constant: true, enabled: true },
            { id: 1, comment: '异常', keys: [], content: '缺词', constant: false, enabled: true },
          ],
        },
        extensions: {
          regex_scripts: [{ id: 'r1', scriptName: '坏正则', findRegex: '/[未闭合(/g' }],
        },
      },
    },
    meta: {},
  }
  const wb = { name: '共享书', entries: { '0': { uid: 0, comment: '秘境', key: ['秘境'], content: '蓝色光门', constant: false, disable: false } } }
  const h = createHarness({
    'cards/demo.json': JSON.stringify(card, null, 2),
    'worldbooks/shared.json': JSON.stringify(wb, null, 2),
  })
  h.bindings['cards/demo.json'] = { version: 2, sources: [{ kind: 'standalone', path: 'worldbooks/shared.json' }] }
  h.bindings['cards/other.json'] = { version: 2, sources: [{ kind: 'standalone', path: 'worldbooks/shared.json' }] }

  const exec = { agent: { session: { id: 's1' } } }

  // 1. outline detects shared worldbook, empty keys, broken regex
  const outline = await h.tool.execute({ action: 'outline' }, exec)
  assert.match(outline.text, /共享中/)
  assert.match(outline.text, /缺少触发关键词/)
  assert.match(outline.text, /正则编译失败/)

  // 2. batch read with /data/... shorthand
  const readRes = await h.tool.execute({ action: 'read', pointers: ['/data/description', '/data/first_mes'], numbered: true }, exec)
  assert.match(readRes.text, /\[P1\]/)
  assert.match(readRes.text, /青瓷茶盏/)

  // 3. search
  const searchRes = await h.tool.execute({ action: 'search', query: '青岚镇' }, exec)
  assert.match(searchRes.text, /\/raw\/data\/description/)
  assert.match(searchRes.text, /\/raw\/data\/character_book\/entries\/0\/content/)

  // 4. atomic patch: textPatch + append + replaceAll + delete
  const patchRes = await h.tool.execute({
    action: 'patch',
    ops: [
      { op: 'textPatch', path: '/raw/data/first_mes', edits: [{ oldText: '青瓷茶盏', newText: '白玉茶盏' }, { oldText: '删除句。', newText: '' }] },
      { op: 'append', path: '/raw/data/tags', value: '悬疑' },
      { op: 'replaceAll', from: '青岚镇', to: '苍梧镇' },
      { op: 'delete', path: '/raw/data/extensions/regex_scripts/0' },
    ],
  }, exec)
  assert.equal(patchRes.valid, true)
  assert.match(patchRes.text, /残留 0 处/)
  assert.match(patchRes.text, /无需再调 outline\/read\/validate 复查/)
  const saved = JSON.parse(h.files['cards/demo.json'])
  assert.equal(saved.raw.data.first_mes, '第一段白玉茶盏。\n\n第二段保留句。')
  assert.deepEqual(saved.raw.data.tags, ['古风', '悬疑'])
  assert.equal(saved.raw.data.description, '住在苍梧镇的掌柜。')
  assert.equal(saved.raw.data.character_book.entries[0].content, '苍梧镇多雨。')
  assert.equal(saved.raw.data.extensions.regex_scripts.length, 0)

  // 5. isolateWorldbook
  const iso = await h.tool.execute({ action: 'isolateWorldbook', copyName: 'isolated_demo' }, exec)
  assert.equal(iso.path, 'worldbooks/isolated_demo.json')
  assert.ok(h.files['worldbooks/isolated_demo.json'])
  assert.equal(h.bindings['cards/demo.json'].sources[0].path, 'worldbooks/isolated_demo.json')
  assert.equal(h.bindings['cards/other.json'].sources[0].path, 'worldbooks/shared.json')

  // 6. copy card (preserves PNG cover)
  const cp = await h.tool.execute({ action: 'copy', copyName: 'demo_copy' }, exec)
  assert.equal(cp.path, 'cards/demo_copy.json')
  assert.ok(h.files['cards/demo_copy.json'])
  assert.match(cp.text, /封面已复制：是/)
})
