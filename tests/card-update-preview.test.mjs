import { workbenchDom } from './fixtures/workbench-dom.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

const source = await readFile(new URL('../tavern-plugin/src/client/modules/card-update-dialog.js', import.meta.url), 'utf8')
const file = (text, name) => Object.assign(new Blob([text]), { name })

function loadApi(env) {
  return vm.runInNewContext(source + ';({ readTavernCardUpdateMetadata, tavernCardUpdateMetadata, tavernCardPackDecisions, TavernCardUpdateDialog })', {
    ...env, TextDecoder, Uint8Array, atob,
    parseCardFile: async file => ({ kind: 'text', text: await file.text() }),
  })
}
const api = loadApi()
const packs = (choices, removed = []) => [
  { packId: 'a', title: '示例卡', choices, removed },
  { packId: 'b', title: '通用SE', choices, removed: [] },
]

test('a PNG or JSON card is read in the browser; an archive is left to the server', async () => {
  assert.equal((await api.readTavernCardUpdateMetadata(file(JSON.stringify({ name: 'Old', character_version: '0.6.0' }), 'old.json'))).version, '0.6.0')
  assert.equal(api.tavernCardUpdateMetadata({ data: { name: 'Unversioned' } }).version, '')
  await assert.rejects(api.readTavernCardUpdateMetadata({ name: 'big.json', size: 3 * 1024 * 1024 }), /更新时读取/)
  assert.deepEqual({ ...api.tavernCardPackDecisions(packs([]), 'merge') }, { a: 'merge', b: 'merge' })
})

test('import: the card\u2019s packs with program files are named with what they hold, and the button confirms them', async t => {
  const dom = await workbenchDom(t)
  const { TavernCardUpdateDialog } = loadApi(dom)
  const dialog = props => dom.render(TavernCardUpdateDialog, props)
  const scriptPacks = [{ packId: 'a', title: '三角机构', scripts: { files: ['perform/award.html', 'perform/harm.html'], widgets: ['状态栏'] } }]
  const shown = await dialog({ mode: 'import', incoming: { name: '三角机构', version: '1.2.3' }, packs: [], scriptPacks, ready: true })
  assert.match(shown, /素材包里有程序1/)
  assert.match(shown, /三角机构模组：状态栏程序文件：perform\/award\.html、perform\/harm\.html/)
  assert.match(shown, /只导入你信任的卡/)
  assert.match(shown, /确认导入$/)
  assert.doesNotMatch(await dialog({ mode: 'import', incoming: { name: '普通卡' }, packs: [], ready: true }), /程序|确认导入/)
})