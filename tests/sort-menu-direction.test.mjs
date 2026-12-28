// 共用排序菜单的正序 | 倒序一行。
// expand the shared emotion dependency in isolated client fragments.
import {withSpriteEmotionSource} from './helpers/sprite-emotion-source.mjs'
// object insertion order is not figure identity or the selected option value.
import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFile} from 'node:fs/promises'
import {assetRenderer,walk,text} from './fixtures/asset-editor-renderer.mjs'
import {clientSourceUrl} from './helpers/client-source.mjs'
let source=await readFile(new URL('../tavern-plugin/src/client/asset-pack-ui.js',import.meta.url),'utf8')
// production shared colour contract.
source=source.split('// @include-shared figure-auto-color.cjs').join(await readFile(new URL('../tavern-plugin/shared/figure-auto-color.cjs',import.meta.url),'utf8'));
source=source.split('// @include-shared asset-image-publication.cjs').join(await readFile(new URL('../tavern-plugin/shared/asset-image-publication.cjs',import.meta.url),'utf8'));
// UI and transcript evaluate the same pure avatar resolver.
source=source.split('// @include-protocol director-commands.cjs').join(await readFile(new URL('../tavern-plugin/packages/dsh-presentation-protocol/src/director-commands.cjs',import.meta.url),'utf8'));
source=source.split('// @include-protocol asset-tags.cjs').join(await readFile(new URL('../tavern-plugin/packages/dsh-presentation-protocol/src/asset-tags.cjs',import.meta.url),'utf8'));
source=source.split('// @include-domain pack-avatar.cjs').join(withSpriteEmotionSource(await readFile(new URL('../tavern-plugin/lib/domain/pack-avatar.cjs',import.meta.url),'utf8')));
// the figure voice page is its own included module.
// SortMenu is a core view, available before a stage card binds its pages.
for(const name of ['figure','spine','import','voice','opening','character','entry','catalogue','setup','style']) source=source.split('// @include asset-pack-'+name+'-ui.js').join(await readFile(new URL('../tavern-plugin/src/client/asset-pack-'+name+'-ui.js',import.meta.url),'utf8'))
// the shared Spinner is bundled before the asset views (main.js).
// new settings controls use the same production declaration validator.
for(const name of ['asset-pack-widgets.js','widget-contracts.cjs','widget-settings-ui.js','mod-library.js','mod-page.js','mod-config-pages.js','mod-settings.js'] /* mod library lives inside the pack UI closure */){const included=await readFile(new URL('../tavern-plugin/src/client/'+name,import.meta.url),'utf8');source=source.replace('// @include '+name,()=>included)}
const shared = await Promise.all(['hidden-confirms.js', 'spinner.js', 'inline-field.js', 'mod-config-ui.js', 'browser-speech.cjs'].map(file => readFile(clientSourceUrl(file), 'utf8')))
source = [...shared, source].join('\n')

// 世界书库与条目共用的排序菜单：可以显式选方向，也可以再点当前项反向。
async function openMenu(r, context, props) {
  const SortMenu = context.views(r.React).SortMenu
  r.render(SortMenu, props)
  let tree = await r.settle()
  const trigger = walk(tree).find(node => node.props['aria-expanded'] !== undefined && typeof node.props.onClick === 'function')
  trigger.props.onClick({ currentTarget: {}, preventDefault() {}, stopPropagation() {} })
  return r.settle()
}
const sorts = [['imported', '导入时间'], ['name', '名称'], ['entries', '条目数']]
test('带正倒序的排序菜单：顶上一行正序 | 倒序，在排序项之前', async t => {
  const r = assetRenderer(); t.after(() => r.dispose())
  const context = { tavernModernUi: { UI: { Segmented: "kit-segmented" }, workbenches: { AssetPackPrimitives: { PackButtonUi: "button" } } }, React: r.React, document: { activeElement: null, addEventListener() {}, removeEventListener() {} }, window: { addEventListener() {}, removeEventListener() {} }, setInterval, clearInterval, setTimeout, clearTimeout }
  vm.runInNewContext(source + ';this.views=createAssetPackUI;', context)
  const calls = []
  const tree = await openMenu(r, context, { sort: 'name', sorts, reversed: false, onSort: value => calls.push(['sort', value]), onReverse: value => calls.push(['reverse', value]) })
  const nodes = walk(tree)
  const group = nodes.find(node => node.type === 'kit-segmented')
  assert.ok(group, '菜单里没有正序 | 倒序')
  const ways = Array.from(group.props.options)
  assert.deepEqual(ways.map(option => text(option.label)), ['正序', '倒序'])
  assert.deepEqual(ways.map(option => option.value === group.props.value), [true, false])
  const items = nodes.filter(node => node.props.role === 'menuitemradio')
  assert.deepEqual(items.map(text), ['按导入时间', '按名称', '按条目数'])
  assert.equal(items[1].props['aria-label'], '按名称，正序')
  assert.ok(nodes.indexOf(group) < nodes.indexOf(items[0]), '正序 | 倒序要在排序项上面')
  group.props.onValueChange(ways[1].value)
  assert.deepEqual(calls, [['reverse', true]])
  items[1].props.onClick()
  assert.deepEqual(calls, [['reverse', true], ['reverse', true]], '再点当前项切换方向')
  items[2].props.onClick()
  assert.deepEqual(calls, [['reverse', true], ['reverse', true], ['sort', 'entries']])
})

test('没有正倒序的排序菜单不出这一行', async t => {
  const r = assetRenderer(); t.after(() => r.dispose())
  const context = { tavernModernUi: { UI: { Segmented: "kit-segmented" }, workbenches: { AssetPackPrimitives: { PackButtonUi: "button" } } }, React: r.React, document: { activeElement: null, addEventListener() {}, removeEventListener() {} }, window: { addEventListener() {}, removeEventListener() {} }, setInterval, clearInterval, setTimeout, clearTimeout }
  vm.runInNewContext(source + ';this.views=createAssetPackUI;', context)
  const tree = await openMenu(r, context, { sort: 'imported', sorts, onSort() {} })
  assert.equal(walk(tree).some(node => node.type === 'kit-segmented'), false)
  assert.equal(walk(tree).filter(node => node.props.role === 'menuitemradio').length, 3)
})